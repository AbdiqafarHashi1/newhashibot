"""112 frozen causal approaches, 28 correlated mechanism families; no threshold grid."""
from __future__ import annotations
import hashlib
import json

# Every row changes an entry or selection mechanism. Stops/exits below are part
# of the complete approach, never counted again as an independent edge.
GROUPS = [
 ("adaptive_trend", [
  ("ema_stack_reclaim", "EMA8>21>55 (or inverse), close freshly reclaims EMA8 after a pullback", "trend"),
  ("adaptive_average_turn", "Kaufman adaptive mean turns with efficiency>0.35 and price crosses it", "trend"),
  ("regression_slope_acceptance", "20-bar OLS slope significance exceeds 2 and residual crosses toward fitted trend", "trend"),
  ("kalman_innovation_drift", "Recursive local-level innovation exceeds one ATR with positive smoothed drift", "trend")]),
 ("return_momentum", [
  ("normalized_return_firstpass", "Six-bar return first exceeds 1.5 lagged return-volatility units", "trend"),
  ("multihorizon_consensus", "3/12/48-bar returns first agree and 12-bar displacement exceeds ATR", "trend"),
  ("momentum_acceleration", "Six-bar momentum acceleration changes sign with positive 24-bar drift", "trend"),
  ("macd_histogram_restart", "MACD histogram turns from negative to positive while slow trend retains direction", "trend")]),
 ("range_acceptance", [
  ("donchian_two_close_acceptance", "Two completed closes beyond the pre-break 20-bar extreme", "breakout"),
  ("quantile_tail_acceptance", "Close crosses prior 40-bar 90th/10th percentile with expanding ATR", "breakout"),
  ("close_only_channel_escape", "Close clears all prior 12 closes by 0.2ATR while candle body dominates", "breakout"),
  ("channel_center_migration", "20-bar high/low midpoint rises/falls for three bars and price crosses it", "trend")]),
 ("volatility_release", [
  ("bollinger_keltner_release", "Bollinger width leaves prior Keltner containment and price clears band", "breakout"),
  ("narrow_range_seven_escape", "Prior candle is smallest of seven ranges, next close clears its extreme", "breakout"),
  ("inside_bar_mother_escape", "Inside bar completes, next close breaks its enclosing mother bar", "breakout"),
  ("realized_variance_jump", "Current squared return exceeds four times lagged variance after low volatility", "breakout")]),
 ("trend_retracement", [
  ("ema_retest_rejection", "Trend-aligned wick retests EMA21 and closes beyond prior candle high/low", "structural"),
  ("impulse_half_retracement", "Large three-bar impulse, retrace to its midpoint, resume across prior close", "structural"),
  ("trend_channel_edge_bounce", "Price touches adverse Donchian edge inside a positive/negative long OLS trend", "structural"),
  ("higher_low_break", "Causal confirmed higher low/lower high followed by near-term structure break", "structural")]),
 ("distribution_reversion", [
  ("gaussian_band_reentry", "Price re-enters prior 20-bar two-sigma band in low efficiency state", "mean"),
  ("robust_median_reentry", "Price crosses inward from two rolling median absolute deviations", "mean"),
  ("regression_residual_reversion", "Detrended OLS residual crosses inward from two residual scales", "mean"),
  ("empirical_tail_recovery", "Close leaves prior 48-bar bottom/top empirical 5% tail toward median", "mean")]),
 ("oscillator_reversion", [
  ("rsi_failure_swing", "RSI14 turns from below25/above75 while price fails to extend preceding extreme", "mean"),
  ("stochastic_range_cross", "Stochastic K crosses D from outer quintile in a low ADX range", "mean"),
  ("cci_zero_recovery", "CCI crosses back through100/-100 after a 200-unit excursion", "mean"),
  ("williams_exhaustion", "Williams range position reverses after three persistent tail observations", "mean")]),
 ("oscillator_trend", [
  ("rsi_centerline_regime", "RSI crosses50 with aligned long trend and elevated directional movement", "trend"),
  ("stochastic_bull_range_shift", "Stochastic leaves middle range into trend extreme with rising ADX", "trend"),
  ("cci_trend_launch", "CCI first exceeds150/-150 while price breaks a ten-bar close range", "trend"),
  ("macd_signal_cross", "MACD crosses signal on correct side of zero with price above/below EMA55", "trend")]),
 ("candle_auction", [
  ("engulfing_at_extreme", "Body engulfs prior opposite candle at a ten-bar range extreme", "structural"),
  ("pin_rejection_at_extreme", "Wick twice body rejects a ten-bar extreme; close is opposite range quartile", "structural"),
  ("three_candle_reversal", "Large adverse candle, small pause, then recovery beyond first body's midpoint", "structural"),
  ("outside_bar_close_dominance", "Outside bar finishes beyond previous close in outer quarter after low ADX", "structural")]),
 ("confirmed_structure", [
  ("double_extreme_divergence", "New20-bar price extreme but RSI fails its corresponding lagged extreme", "structural"),
  ("failed_range_auction", "Wick exceeds prior20-bar extreme but close rejects it and crosses prior midpoint", "structural"),
  ("swing_neckline_reversal", "Confirmed swing reversal crosses the previous six-bar opposite extreme", "structural"),
  ("three_drive_exhaustion", "Three successive highs/lows with shrinking impulse and closing reversal", "structural")]),
 ("detrended_cycle", [
  ("detrended_zero_turn", "Detrended price oscillator crosses zero after an opposite slope turn", "mean"),
  ("fisher_tail_turn", "Fisher-transformed rolling range position turns from an extreme", "mean"),
  ("stochastic_rsi_recovery", "RSI's own rolling percentile crosses inward from its bottom/top decile", "mean"),
  ("two_scale_cycle_alignment", "Short detrended cycle turns while longer cycle is on the same half", "mean")]),
 ("volatility_condition", [
  ("quiet_trend_resume", "Long drift persists while ATR is below lagged median and short return resumes", "trend"),
  ("volatility_shock_reversal", "Two-ATR candle reverses more than halfway after expanding range shock", "structural"),
  ("post_shock_compression_escape", "After a known volatility spike, three compressing candles break impulse edge", "breakout"),
  ("semivariance_imbalance", "Upside/downside semivariance imbalance turns with same-side return breakout", "trend")]),
 ("path_regime", [
  ("efficiency_regime_switch", "Efficiency crosses0.4 from chop and six-bar direction is persistent", "trend"),
  ("choppiness_range_rotation", "High choppiness plus price rejection from outer rolling range quartile", "mean"),
  ("sign_entropy_collapse", "Return-sign entropy falls from balanced to directional with a new run", "trend"),
  ("variance_ratio_rotation", "Lagged four-step variance ratio<0.8 with inward two-sigma price crossing", "mean")]),
 ("linear_forecast", [
  ("positive_ar_forecast", "Lagged AR1 positive coefficient forecasts a >0.4sigma next return", "trend"),
  ("negative_ar_forecast", "Lagged AR1 negative coefficient forecasts reversal of a large current return", "mean"),
  ("drift_tstat_forecast", "Lagged mean-return t statistic crosses2 while latest return agrees", "trend"),
  ("rolling_ols_forecast_reclaim", "Regression endpoint forecast crosses price with significant stable slope", "trend")]),
 ("conditional_history", [
  ("run_conditioned_continuation", "Prior known responses after two same-sign closes favor current run direction", "trend"),
  ("shock_conditioned_reversal", "Prior known next-bar responses to one-sigma shocks favor reversal", "mean"),
  ("candle_location_forecast", "Lagged conditional return after outer-quarter closes agrees with current close location", "trend"),
  ("range_state_forecast", "Lagged conditional return after wide-range bars favors current wide-bar direction", "trend")]),
 ("change_detection", [
  ("cusum_drift_detection", "Positive/negative return CUSUM crosses a three-sigma accumulated boundary", "trend"),
  ("mean_shift_detection", "Recent four returns differ from prior twenty by two standard errors", "breakout"),
  ("volatility_shift_breakout", "Short realized variance jumps over long variance and close clears prior range", "breakout"),
  ("median_shift_reversal", "Fast median recovers through slow median after a statistically large excursion", "mean")]),
 ("round_number_levels", [
  ("round_level_acceleration", "Close crosses a fixed native round price level with large directional body", "breakout"),
  ("round_level_rejection", "Wick tests fixed round level and closes away by at least0.25ATR", "structural"),
  ("round_level_retest", "Prior close crossed a round level; next wick retests and closes on breakout side", "structural"),
  ("round_level_failed_cross", "Prior close crossed a round level; next close returns to previous side", "mean")]),
 ("previous_day_levels", [
  ("previous_day_range_acceptance", "Two completed closes accept beyond the prior UTC day's observed extreme", "breakout"),
  ("previous_day_range_rejection", "Current wick rejects prior UTC day's observed extreme", "structural"),
  ("previous_day_pivot_rotation", "Price recovers through prior-day HLC pivot in low trend state", "mean"),
  ("previous_day_midpoint_trend", "Price recovers prior-day midpoint in the direction of that prior-day body", "trend")]),
 ("session_transfer", [
  ("asia_range_europe_acceptance", "After07UTC, two closes accept beyond fully observed00–06UTC range", "breakout"),
  ("europe_impulse_us_pullback", "After13UTC, recover morning impulse midpoint toward its known direction", "structural"),
  ("asia_extreme_rejection", "After07UTC, reject the fully observed00–06UTC range extreme", "mean"),
  ("morning_afternoon_reversal", "After13UTC, reverse through fully observed07–12UTC midpoint opposite morning body", "mean")]),
 ("intraday_seasonality", [
  ("same_clock_drift", "Prior20 observed same-clock next returns have t-stat>2 and current return agrees", "trend"),
  ("same_clock_reversal", "Prior20 same-clock responses favor reversal of current large return", "mean"),
  ("session_open_drift", "Prior20 known UTC07 opening-hour returns favor direction and current first bar agrees", "trend"),
  ("session_close_drift", "Prior20 known UTC17 next-hour returns favor direction, entered only at17UTC", "trend")]),
 ("path_asymmetry", [
  ("range_skew_trend", "Rolling return skew changes sign with return beyond prior close channel", "trend"),
  ("downside_compression_recovery", "Downside ranges shrink for three bars then upside close clears their highs", "structural"),
  ("wick_pressure_rotation", "Summed lower-minus-upper wick imbalance turns while price is below/above median", "mean"),
  ("close_location_persistence", "Five-bar mean close location exceeds0.7 and makes fresh range progress", "trend")]),
 ("drawdown_recovery", [
  ("underwater_recovery_break", "Price recovers half a two-ATR drawdown from a known rolling peak", "trend"),
  ("drawup_failure_reversal", "Price loses half a two-ATR drawup while short trend turns downward", "mean"),
  ("time_underwater_breakout", "After>=12 bars below a known rolling peak, price closes at new high", "breakout"),
  ("fast_recovery_acceptance", "Full three-bar recovery of prior shock closes above pre-shock level", "structural")]),
 ("directional_change", [
  ("atr_reversal_event", "Price reverses by one ATR from a causal six-bar extreme with opposite prior drift", "structural"),
  ("overshoot_continuation", "Directional move extends beyond two ATR then holds above/below one-ATR floor", "trend"),
  ("alternating_turn_break", "Alternating short returns resolve with a close through five-bar extreme", "breakout"),
  ("range_duration_release", "At least six inside-range closes finish with displacement beyond fixed range", "breakout")]),
 ("intraday_range_lifecycle", [
  ("day_open_displacement_recovery", "Price returns through known UTC-day open after one-ATR adverse excursion", "mean"),
  ("day_range_expansion_follow", "Developing day range expands above prior-day median range with strong close", "breakout"),
  ("day_extreme_time_rejection", "After14UTC, reject a running day extreme established at least one hour earlier", "mean"),
  ("opening_drive_stall", "Known first-hour drive stalls for three bars and reverses through recent midpoint", "mean")]),
 ("causal_signal_combination", [
  ("trend_reversion_regime_router", "High-efficiency EMA breakout or low-efficiency distribution reentry, never both", "adaptive"),
  ("three_source_consensus", "Independent trend, return and candle-location votes all first agree", "trend"),
  ("breakout_rejection_sequence", "Failed breakout followed within three bars by opposite channel break", "structural"),
  ("volatility_momentum_disagreement", "Strong trend but waning variance/body; take confirmed reversal across EMA8", "mean")]),
 ("usd_panel_breadth", [
  ("usd_breadth_acceleration", "Four of five correctly USD-oriented returns agree; trade a lagging quoted leg on resumption", "trend"),
  ("usd_breadth_reversal", "USD breadth crosses zero after unanimity and target leg crosses its short mean", "mean"),
  ("usd_dispersion_convergence", "FX leg's standardized return deviates from same-time USD median then turns inward", "mean"),
  ("usd_dispersion_breakout", "FX dispersion expands and a quoted leading leg clears its own prior range", "breakout")]),
 ("panel_residual", [
  ("lagged_beta_residual_revert", "Lagged regression beta residual exceeds two sigma then returns inward", "mean"),
  ("residual_momentum_launch", "Residual innovation exceeds two sigma with same-direction own trend", "trend"),
  ("panel_lead_catchup", "Prior-hour panel move exceeds one sigma while target lagged, then target resumes", "trend"),
  ("panel_agreement_filter", "Own structural breakout occurs with at least four correct USD-oriented confirmations", "breakout")]),
 ("gold_currency_relation", [
  ("gold_dollar_divergence_revert", "Gold and equal-weight foreign-currency USD basket diverge by two normalized units then revert", "mean"),
  ("gold_dollar_joint_momentum", "Gold and currency basket jointly turn positive/negative with own trend confirmation", "trend"),
  ("gold_safehaven_decoupling", "Gold rises against strengthening USD (or inverse) after persistent divergence", "breakout"),
  ("gold_currency_lag_recovery", "Currency basket moved first; Gold crosses short mean in corresponding direction", "trend")]),
]

STYLES = {
 "trend": {"stop":"1.5ATR", "targetR":3.0, "holdBars":24, "rapidHoldSeconds":600, "management":"EMA21 opposite close"},
 "breakout": {"stop":"1.25ATR", "targetR":2.5, "holdBars":12, "rapidHoldSeconds":180, "management":"prior six-bar channel opposite close"},
 "structural": {"stop":"previous six-bar extreme, min0.75ATR max2.5ATR", "targetR":2.0, "holdBars":12, "rapidHoldSeconds":300, "management":"none"},
 "mean": {"stop":"1.5ATR", "targetR":1.5, "holdBars":8, "rapidHoldSeconds":120, "management":"frozen EMA21 target when positive, capped2R"},
 "adaptive": {"stop":"1.5ATR", "targetR":2.0, "holdBars":16, "rapidHoldSeconds":300, "management":"EMA21 opposite close after one ATR favorable close"},
}

def catalog():
 result=[]
 for family, rules in GROUPS:
  for name, hypothesis, style in rules:
   n=len(result)+1
   result.append({"id":f"FMB{n:03d}_{name}","number":n,"family":family,"hypothesis":hypothesis,"style":style,
     "singleInstrument":n<=100,"frameMinutes":15,"rapidFrameMinutes":1 if n<=100 else None,
     **STYLES[style]})
 assert len(result)==112 and len({x["id"] for x in result})==112
 return result

def fingerprint(value):
 return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()

if __name__=='__main__':
 print(json.dumps({"families":len(GROUPS),"approaches":catalog(),"catalogHash":fingerprint(catalog())},indent=2))
