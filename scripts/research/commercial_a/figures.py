"""All-purchase Evaluation completion and continuous Funded payout frequency."""
import os
from pathlib import Path
os.environ.setdefault("MPLCONFIGDIR", "/tmp/hashibot-mission-a-matplotlib")
os.environ.setdefault("XDG_CACHE_HOME", "/tmp/hashibot-mission-a-font-cache")
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from reference import EVIDENCE, DAY, read_json


def main():
    colors=["#536c84","#ac6519","#166b5b"]
    fig,(a,b)=plt.subplots(1,2,figsize=(12.5,4.5),layout="constrained",gridspec_kw={"width_ratios":[1.18,1]})
    for color,(label,name) in zip(colors,[("Cell 47 V1","evaluation/V1--base.json.gz"),
              ("Guarded V2","evaluation/guarded-V2--base.json.gz"),("Shock route","transfer/benchmark--eval-loss_room--base.json.gz")]):
        paths=read_json(EVIDENCE/name)["cases"]
        days=sorted((r["phases"][1]["passed_at"]-r["start"])/DAY for r in paths if len(r["phases"])==2)
        observed=[d for d in days if d<=90]
        a.step([0,*observed,90],[0,*[100*(n+1)/len(paths) for n in range(len(observed))],100*len(observed)/len(paths)],
               where="post",label=label,color=color,lw=2)
    a.axvline(30,color="#454545",ls=":",lw=1)
    a.scatter([30],[55],marker="D",s=35,color="#222",label="First majority on 20 starts")
    a.set(xlim=(0,90),ylim=(0,80),xlabel="Calendar days from purchase",ylabel="Completed both phases (% of 20 purchases)",
          title="Evaluation completion on the benchmark")
    a.legend(frameon=False,fontsize=8,loc="lower right")
    positions=np.arange(3)
    labels=["Protected rolling\n2% threshold","C1 + C2\n5% target","C1 + C2 + shock\n5%, principal reserve"]
    for shift,window,total,color,label in [(-.18,"benchmark",22,colors[2],"2025–Oct 2026 · 22 months"),(.18,"prior-2024",9,colors[0],"Jan–Sep 2024 · 9 months")]:
        arms=["F0","F6-core-adaptive","replace-C6-reserve-principal"]
        values=[read_json(EVIDENCE/f"transfer/{window}--{arm}--base.json.gz")["continuous"]["terminal"]["payouts"] for arm in arms]
        bars=b.bar(positions+shift,np.array(values)*100/total,width=.35,color=color,label=label)
        b.bar_label(bars,labels=[f"{v}/{total}" for v in values],padding=3,fontsize=9)
    b.set(xticks=positions,xticklabels=labels,ylim=(0,60),ylabel="Paying months (% of calendar months)",
          title="Funded payout frequency on continuous equity")
    b.legend(frameon=False,fontsize=8,loc="upper right")
    for ax in (a,b):
        ax.spines[["top","right"]].set_visible(False)
        ax.grid(axis="y",color="#dce2e4",linewidth=.6)
        ax.set_axisbelow(True)
    fig.savefig(EVIDENCE/"commercial-outcomes.png",dpi=155,metadata={"Software":"HashiBot Mission A, matplotlib"})


if __name__=="__main__":
    main()

