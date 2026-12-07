import assert from 'node:assert/strict';
import test from 'node:test';
import {executionCandidatePresets} from '../../supabase/functions/_shared/execution-strategy-presets.ts';
import {onboardingAccountPolicy} from '../../supabase/functions/_shared/onboarding-policy.ts';
import {validateAdminAccountControls} from '../../supabase/functions/_shared/admin-account-controls.ts';
import {personalCryptoAggressiveDemoLimits, CRYPTO_AGGRESSIVE_PULLBACK as primary,
  CRYPTO_AGGRESSIVE_CONTINUATION as continuation} from '../../supabase/functions/_shared/personal-crypto-aggressive-demo.ts';

test('the demo pair appears only with both measured and enabled strategy choices',()=>{
  const find=(ids:string[],env='testnet',account='PERSONAL')=>
    executionCandidatePresets('BINANCE',account,ids,env).filter(p=>p.id.startsWith('crypto-aggressive-')&&p.id.endsWith('-demo'));
  assert.deepEqual(find([primary,continuation]).map(p=>p.ids),[[primary,continuation],[primary]]);
  assert.deepEqual(find([primary]).map(p=>p.ids),[[primary]]);
  assert.deepEqual(find([continuation]),[]);
  assert.deepEqual(find([primary,continuation],'live'),[]);
  assert.deepEqual(find([primary,continuation],'testnet','PROP_FUNDED'),[]);
});

test('the bounded Aggressive draft saves through the existing provider and account risk validator',()=>{
  for(const [provider,environment] of [['BINANCE','testnet'],['BYBIT','demo']]){
    const limits=personalCryptoAggressiveDemoLimits(provider,environment,'PERSONAL')!;
    const base=onboardingAccountPolicy(provider,'PERSONAL');
    const account={id:'account',customer_id:'customer',provider,environment,account_mode:'PERSONAL',
      policy_profile_id:base.policy_id,policy_version:base.policy_version,
      policy_overrides:{policy_configuration:{preset:'GROWTH',personalRiskProfile:'STANDARD',allowedStrategies:[primary]}}};
    const {configuration}=validateAdminAccountControls(account,{limits:{...limits,houseMoney:'house-money/v1'}},{actorRole:'admin'});
    assert.equal(configuration.riskPerTradePct,2);
    assert.equal(configuration.maxLeverage,10);
    assert.equal(configuration.maxConcurrentPositions,1);
    assert.equal(configuration.maxDailyDrawdownPct,6);
    assert.equal(configuration.maxTotalDrawdownPct,20);
    assert.deepEqual(configuration.allowedStrategies,[primary]);
  }
  assert.equal(personalCryptoAggressiveDemoLimits('BINANCE','live','PERSONAL'),null);
  assert.equal(personalCryptoAggressiveDemoLimits('BYBIT','testnet','PERSONAL'),null);
});
