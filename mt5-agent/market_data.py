"""Publish broker ticks and genuine MT5 candles to durable cloud storage."""

import math
import os
from config import Config
from cloud_client import CloudClient
from logging_config import logger
from mt5_client import MT5Client

REQUIRED_SYMBOLS = ("EURUSD", "GBPUSD", "USDJPY", "AUDUSD", "USDCAD", "XAUUSD")
OPTIONAL_VIP_SYMBOLS = ("XAGUSD", "GBPJPY", "EURJPY", "USDCHF", "NZDUSD", "EURGBP", "AUDJPY", "GBPCHF", "DXY")
SCANNER_TIMEFRAMES = ("5m", "15m", "1h", "4h")
BOOTSTRAP_BARS = 1000
ROUTINE_BARS = 60
BARS_PER_FRAME_BATCH = 250


class MarketDataPublisher:
    def __init__(self, cloud_client: CloudClient, mt5_client: MT5Client):
        self.cloud_client = cloud_client
        self.mt5_client = mt5_client
        self._seeded_accounts = set()
        self._vip_seeded = set()

    def publish(self, account_id: str) -> bool:
        if not account_id or not self.mt5_client.check_connection():
            return False
        bootstrap = Config.DATA_ONLY and account_id not in self._seeded_accounts
        vip = Config.DATA_ONLY and os.environ.get("VIP_MARKET_DATA", "").upper() == "TRUE"
        frames_requested = (*SCANNER_TIMEFRAMES, "1d") if vip else SCANNER_TIMEFRAMES
        symbols = (*REQUIRED_SYMBOLS, *OPTIONAL_VIP_SYMBOLS) if vip else REQUIRED_SYMBOLS
        per_frame_batch = min(BARS_PER_FRAME_BATCH, 1000 // len(frames_requested))
        feeds, frames, seeded = [], [], []
        for canonical in symbols:
            required = not vip and canonical in REQUIRED_SYMBOLS
            requested = ("4h",) if canonical == "DXY" else frames_requested
            broker_lookup = os.environ.get("VIP_DXY_BROKER_SYMBOL", canonical) if canonical == "DXY" else canonical
            spec = self.mt5_client.get_symbol_info(broker_lookup)
            if not spec:
                logger.warning("operation=market_data_extract symbol=%s error_code=MT5_SYMBOL_UNAVAILABLE", canonical)
                if required:
                    return False
                continue
            requests = {}
            for tf in requested:
                seed = (account_id, canonical, tf) not in self._vip_seeded if vip else bootstrap
                requests.setdefault(BOOTSTRAP_BARS if seed else ROUTINE_BARS, []).append(tf)
            group, feed = {}, None
            for count, batch_frames in requests.items():
                try:
                    snapshot = self.mt5_client.get_market_data(canonical, spec["broker_symbol"], batch_frames, bars=count)
                except (RuntimeError, ValueError) as error:
                    logger.warning("operation=market_data_extract symbol=%s error_code=%s", canonical, str(error))
                    if required:
                        return False
                    continue
                feed = snapshot
                for tf in batch_frames:
                    rows = sorted((c for c in snapshot["candles"] if c["timeframe"] == tf), key=lambda c: c["open_time"])
                    group[tf] = rows
                    if vip and len(rows) >= 240:
                        seeded.append((account_id, canonical, tf))
            if feed is None:
                continue
            if any(not rows for rows in group.values()):
                logger.warning("operation=market_data_extract symbol=%s error_code=MT5_CANDLES_UNAVAILABLE", canonical)
                if required:
                    return False
            if vip:
                group = {tf: rows for tf, rows in group.items() if len(rows) >= 55}
            if not group:
                continue
            feeds.append(feed)
            frames.append(group)
        # The bridge accepts at most 1,000 candles per symbol, across the requested frames.
        # Seed longer history once in bounded batches, newest first. A failed batch
        # never marks the account seeded; durable upsert identities make retry safe.
        if not feeds:
            return False
        # Keep the latest open/closed pair with VIP history pages so an old page
        # cannot replace fresh per-frame coverage at the bridge.
        page_size = per_frame_batch - 2 if vip else per_frame_batch
        batches = max(math.ceil(len(rows)/page_size) for group in frames for rows in group.values())
        for index in range(batches):
            payload = []
            for feed, group in zip(feeds, frames):
                candles = []
                for tf, rows in group.items():
                    end = len(rows)-index*page_size
                    chunk = rows[max(0,end-page_size):max(0,end)]
                    if len(chunk) < ROUTINE_BARS:
                        merged = {c['open_time']:c for c in rows[-ROUTINE_BARS:] + chunk}
                        chunk = sorted(merged.values(), key=lambda c:c['open_time'])
                    elif vip and index:
                        chunk = list({c['open_time']: c for c in chunk + rows[-2:]}.values())
                    candles.extend(chunk)
                payload.append({**feed, 'candles':candles})
            if not self.cloud_client.publish_market_data(account_id, payload, vip_analysis=vip):
                logger.warning('operation=market_data_publish batch=%s error_code=MT5_MARKET_DATA_PUBLISH_FAILED', index)
                return False
        if vip:
            self._vip_seeded.update(seeded)
        else:
            self._seeded_accounts.add(account_id)
        logger.info('operation=market_data_publish feeds=%s history_seed=%s batches=%s error_code=NONE', len(feeds), bool(seeded) if vip else bootstrap, batches)
        return True
