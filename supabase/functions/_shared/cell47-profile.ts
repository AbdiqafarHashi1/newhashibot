/** Cell 47 profile versions pinned to the promotion receipt at 630ab3d. */
import {HYRO_INSTANT_PRESET,HYRO_INSTANT_TERMS} from './hyro-instant-program.ts';
export const CELL47_BUNDLE = "CELL47_CRYPTO_PROP" as const;
export const CELL47_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "XRPUSDT", "BNBUSDT", "DOGEUSDT", "AVAXUSDT", "LINKUSDT", "SUIUSDT", "ADAUSDT"] as const;
export const CELL47_ENGINES = ["C1_FVG", "C2_DONCHIAN", "C6_EMA20_50_PULLBACK"] as const;
export type Cell47Symbol = typeof CELL47_SYMBOLS[number];
export type Cell47Engine = typeof CELL47_ENGINES[number];
export const CELL47_STAGES = ["PHASE_1", "PHASE_2", "FUNDED"] as const;
export type Cell47Stage = typeof CELL47_STAGES[number];
export type Cell47Preset = "CFT_2STEP" | "BRIGHT_2STEP" | "HYRO_BYBIT_2STEP" | "BREAKOUT_1STEP_MANUAL" | typeof HYRO_INSTANT_PRESET;

interface Cell47Profile {
  adapter: "MT5_BRIDGE" | "BYBIT_API" | "TELEGRAM_SIGNAL";
  target: Partial<Record<Cell47Stage, number>>;
  risk: Partial<Record<Cell47Stage, number>>;
  sprint: Partial<Record<Cell47Stage, number>>;
  dailyLoss: number;
  staticLoss: number;
  slots: number;
  throttle: {trigger_dd: number; reduced_risk: number; recover_dd: number};
  harvest: {mid_month: number; month_end_min: number};
  profitCap: Partial<Record<Cell47Stage, number>>;
  providerRules?: {contract: string; daily_loss_limit: number; static_loss_limit: number; minimum_profitable_days: number; profitable_day_net_pct: number; payout_cycle_days: number} | typeof HYRO_INSTANT_TERMS;
}
export const CELL47_PRESETS: Readonly<Record<Cell47Preset, Cell47Profile>> = {
  [HYRO_INSTANT_PRESET]: {
    adapter:'BYBIT_API',target:{},risk:{FUNDED:.0035},sprint:{},dailyLoss:-.025,staticLoss:-.045,slots:2,
    throttle:{trigger_dd:-.036,reduced_risk:.0025,recover_dd:-.016},harvest:{mid_month:.03,month_end_min:.03},profitCap:{},providerRules:HYRO_INSTANT_TERMS,
  },
  CFT_2STEP: {
    adapter: "MT5_BRIDGE",
    target: {"PHASE_1": 0.08, "PHASE_2": 0.05},
    risk: {"PHASE_1": 0.0165, "PHASE_2": 0.0145, "FUNDED": 0.0055},
    sprint: {"PHASE_1": 0.022, "PHASE_2": 0.0195},
    dailyLoss: -0.038,
    staticLoss: -0.085,
    slots: 2,
    throttle: {"trigger_dd": -0.036, "reduced_risk": 0.0025, "recover_dd": -0.016},
    harvest: {"mid_month": 0.04, "month_end_min": 0.02},
    profitCap: {},
  },
  BRIGHT_2STEP: {
    adapter: "MT5_BRIDGE",
    target: {"PHASE_1": 0.08, "PHASE_2": 0.05},
    risk: {"PHASE_1": 0.0134, "PHASE_2": 0.012, "FUNDED": 0.0045},
    sprint: {"PHASE_1": 0.0172, "PHASE_2": 0.0153},
    dailyLoss: -0.031,
    staticLoss: -0.068,
    slots: 2,
    throttle: {"trigger_dd": -0.036, "reduced_risk": 0.0025, "recover_dd": -0.016},
    harvest: {"mid_month": 0.04, "month_end_min": 0.02},
    profitCap: {},
    providerRules: {"contract": "BRIGHT_2STEP_CURRENT", "daily_loss_limit": 0.04, "static_loss_limit": 0.08, "minimum_profitable_days": 3, "profitable_day_net_pct": 0.005, "payout_cycle_days": 14},
  },
  HYRO_BYBIT_2STEP: {
    adapter: "BYBIT_API",
    target: {"PHASE_1": 0.1, "PHASE_2": 0.05},
    risk: {"PHASE_1": 0.0165, "PHASE_2": 0.0145, "FUNDED": 0.0055},
    sprint: {"PHASE_1": 0.022, "PHASE_2": 0.0195},
    dailyLoss: -0.038,
    staticLoss: -0.085,
    slots: 2,
    throttle: {"trigger_dd": -0.036, "reduced_risk": 0.0025, "recover_dd": -0.016},
    harvest: {"mid_month": 0.04, "month_end_min": 0.02},
    profitCap: {"PHASE_1": 0.035, "PHASE_2": 0.02},
  },
  BREAKOUT_1STEP_MANUAL: {
    adapter: "TELEGRAM_SIGNAL",
    target: {"PHASE_1": 0.1},
    risk: {"PHASE_1": 0.008, "FUNDED": 0.004},
    sprint: {},
    dailyLoss: -0.021,
    staticLoss: -0.05,
    slots: 1,
    throttle: {"trigger_dd": -0.022, "reduced_risk": 0.002, "recover_dd": -0.01},
    harvest: {"mid_month": 0.035, "month_end_min": 0.02},
    profitCap: {},
  },
};

export function cell47Selection(preset: unknown, stage: unknown) {
  if (typeof preset !== "string" || !Object.hasOwn(CELL47_PRESETS, preset)) throw Error("CELL47_UNKNOWN_PRESET");
  if (!CELL47_STAGES.includes(stage as Cell47Stage)) throw Error("CELL47_UNKNOWN_STAGE");
  const firm = preset as Cell47Preset, accountStage = stage as Cell47Stage;
  const profile = CELL47_PRESETS[firm];
  if (profile.risk[accountStage] === undefined) throw Error("CELL47_STAGE_NOT_SUPPORTED");
  return {firm, accountStage, profile};
}

export function cell47Risk(preset: Cell47Preset, stage: Cell47Stage, equity: number, startingBalance: number, reduced: boolean) {
  const {profile} = cell47Selection(preset, stage);
  if (!Number.isFinite(equity) || !Number.isFinite(startingBalance) || startingBalance <= 0) throw Error("CELL47_BALANCE_REQUIRED");
  const base = profile.risk[stage]!;
  if (stage !== "FUNDED") {
    const sprint = profile.sprint[stage];
    return {risk: sprint !== undefined && equity >= startingBalance * 1.02 ? sprint : base, reduced: false};
  }
  const throttle = profile.throttle;
  const next = reduced ? equity <= startingBalance * (1 + throttle.recover_dd) : equity < startingBalance * (1 + throttle.trigger_dd);
  return {risk: next ? throttle.reduced_risk : base, reduced: next};
}

export function cell47SlotAvailable(preset: Cell47Preset, symbol: Cell47Symbol, openSymbols: readonly string[]) {
  const core = (item: string) => item === "BTCUSDT" || item === "ETHUSDT";
  return openSymbols.length < CELL47_PRESETS[preset].slots && !openSymbols.includes(symbol)
    && (core(symbol) || openSymbols.every(core));
}
