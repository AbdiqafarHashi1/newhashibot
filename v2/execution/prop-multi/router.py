"""Build provider-specific demo drafts from common prop intents."""

def mt5(intent):
    return {'kind': 'MT5_BRIDGE_DRAFT', 'command': intent['action'],
            'broker_symbol': intent.get('venue_symbol'), 'position_ticket': intent.get('position_id'),
            'side': intent.get('side'), 'size_base_units': intent.get('quantity'),
            'volume_conversion_required': intent['action'] == 'ENTRY'}


def bybit(intent):
    draft = {'kind': 'BYBIT_API_DRAFT', 'category': 'linear', 'action': intent['action'],
             'symbol': intent.get('venue_symbol'), 'positionIdx': 0}
    if intent['action'] == 'ENTRY':
        draft.update(orderType='Market', side='Buy' if intent['side']=='long' else 'Sell',
                     qty=str(intent['quantity']), stopLoss=str(intent['stop_loss']),
                     orderLinkId=intent['id'], instrument_quantization_required=True)
    elif intent['action'] == 'CLOSE':
        draft.update(reduceOnly=True, orderType='Market',
                     side='Sell' if intent['side']=='long' else 'Buy', qty=str(intent['quantity']))
    elif intent['action'] == 'REPLACE_STOP':
        draft.update(stopLoss=str(intent['stop_loss']))
    return draft


def telegram(intent):
    fields = [f"DEMO REVIEW · {intent['action']}", intent.get('symbol'), intent.get('side')]
    if intent.get('action') == 'ENTRY':
        exits = intent['exit_policy']
        fields.extend((f"{intent['risk_fraction']:.2%} risk", f"SL {intent['stop_loss']:.8g}",
                       f"TP1 {exits['target_r']:.2f}R for {exits['target_fraction']:.0%}"))
        if intent.get('evaluation_tier'):
            fields.append(intent['evaluation_tier'].replace('_',' ').title())
        if exits['trail_atr_multiple']:
            fields.append(f"Runner trail {exits['trail_atr_multiple']:.1f}× 4H ATR after TP1")
    return {'kind': 'TELEGRAM_SIGNAL_DRAFT', 'manual_only': True,
            'text': ' · '.join(field for field in fields if field)}


def route(adapter, intent):
    return {**intent, 'adapter': adapter, 'execution_mode': 'DEMO_PREVIEW', 'dispatch_allowed': False,
            'transport': {'MT5_BRIDGE': mt5, 'BYBIT_API': bybit, 'TELEGRAM_SIGNAL': telegram}[adapter](intent)}
