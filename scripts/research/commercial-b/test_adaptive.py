import unittest

import numpy as np
import pandas as pd

from adaptive import estimate, regimes, state_name, summarize_history
from panel import DAY, HOUR


class AdaptiveCausality(unittest.TestCase):
    def test_regime_cannot_use_a_future_price_and_requires_complete_market(self):
        index=np.arange(500)*HOUR
        closes=pd.DataFrame({s:(100+np.sin(np.arange(500)/9))*np.exp(np.arange(500)/900) for s in ("BTCUSDT","ETHUSDT")},index=index)
        t=index[462]
        full=regimes(closes)
        self.assertIn(t,full)
        self.assertEqual(full[t],regimes(closes.loc[:t])[t])
        closes.loc[closes.index>t,"BTCUSDT"]*=2.5
        self.assertEqual(full[t],regimes(closes)[t])
        closes.loc[t,"ETHUSDT"]=np.nan
        self.assertNotIn(t,regimes(closes))

    def test_only_mature_known_labels_enter_the_weighted_posterior(self):
        t=220*DAY
        data=[[t-2*DAY,"s","aligned/high",.5,.5],[t-2*DAY,"s","aligned/high",.5,.5],
              [t-2*DAY+1,"s","aligned/high",-3,1],[t-181*DAY,"s","aligned/high",3,1],
              [t-4*DAY,"s","aligned/high",None,1],[t-3*DAY,"s","aligned/high",0,1]]
        pooled,cells=summarize_history(data,t)
        self.assertEqual(pooled["s"].tolist(),[2,.5,1])
        self.assertEqual(cells["s","aligned/high"].tolist(),[2,.5,1])
        self.assertFalse(estimate(pooled,cells,"s","aligned/high")["eligible"])
        unknown=estimate(pooled,cells,"s","unknown")
        self.assertEqual(unknown["pooled"],unknown["ranked"])
        self.assertFalse(unknown["eligible"])
        self.assertEqual(state_name((1,"normal"),-1),"opposed/normal")
        self.assertEqual(state_name((0,"high"),1),"range/high")
