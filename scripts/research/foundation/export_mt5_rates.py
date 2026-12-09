"""Read a bounded native BID history from an already connected Exness demo terminal into an offline file."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", required=True, help="Exact Exness demo server of the reference account")
    parser.add_argument("--symbol", choices=["USDJPY", "GBPUSD"], required=True)
    parser.add_argument("--broker-symbol", required=True, help="Exact Raw Spread symbol including its broker suffix")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if "exness" not in args.server.lower() or not args.broker_symbol.startswith(args.symbol):
        parser.error("Specify the intended Exness server and broker symbol")
    import MetaTrader5 as mt5  # Installed on the terminal host only.
    if not mt5.initialize():
        raise SystemExit("Cannot read the local MetaTrader terminal")
    try:
        account = mt5.account_info()
        if account is None or account.server != args.server or account.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
            raise ValueError("Expected the specified demo terminal")
        spec = mt5.symbol_info(args.broker_symbol)
        if spec is None or spec.chart_mode != mt5.SYMBOL_CHART_MODE_BID:
            raise ValueError("Expected a BID chart for this exact broker symbol")
        tf = mt5.TIMEFRAME_H1 if args.symbol == "USDJPY" else mt5.TIMEFRAME_M15
        start = datetime(2026, 2, 1, tzinfo=timezone.utc)
        end = datetime(2026, 4, 1, tzinfo=timezone.utc)
        result = mt5.copy_rates_range(args.broker_symbol, tf, start, end)
        if result is None or not len(result):
            raise ValueError("No native rate history returned")
        bars = [[int(r["time"]) * 1000, *[float(r[k]) for k in ("open", "high", "low", "close")],
                 int(r["tick_volume"])] for r in result if r["time"] < end.timestamp()]
        data = dict(source="MT5_NATIVE_BID", server=args.server, broker_symbol=args.broker_symbol,
                    symbol=args.symbol, point=spec.point, minutes=60 if args.symbol == "USDJPY" else 15,
                    start=start.isoformat(), end_exclusive=end.isoformat(), bars=bars)
        with args.output.open("x") as output:
            json.dump(data, output, separators=(",", ":"))
        with args.output.open("rb") as saved:
            print(hashlib.file_digest(saved, "sha256").hexdigest(), args.output)
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
