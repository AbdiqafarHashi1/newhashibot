"""Render the five-minute subscriber frequency/win-rate comparison from the final receipt."""
import json
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle

from quotes import OUT


def main():
    periods=json.loads((OUT/"qualification.json").read_text())["periods"]
    fig,ax=plt.subplots(figsize=(8.0,4.8),layout="constrained")
    ax.set_axisbelow(True)
    ax.grid(color="#e3e7e8",linewidth=.7)
    ax.add_patch(Rectangle((4,65),1,10,zorder=1,facecolor="#dceee0",edgecolor="#67856e",linewidth=1))
    ax.text(4.5,70,"Commercial objective",ha="center",va="center",color="#365e40",fontsize=10)
    names={"review":"October","transfer":"April–May","july":"July"}
    displacements={"combined":[(-8,8),(-8,-15),(8,5)],"gold":[(-7,-15),(-6,8),(7,4)]}
    for portfolio,color,marker,legend in (("combined","#15586b","o","Forex and Gold"),("gold","#ac671d","D","Gold alone")):
        for i,(period,label) in enumerate(names.items()):
            data=periods[period]
            stats=data["scenarios"]["5"] if portfolio=="combined" else data["by_asset"]["gold"]
            x=stats["completed"]/data["all_eligible_weekdays"]
            y=100*stats["win_rate"]
            ax.scatter(x,y,color=color,marker=marker,s=66,edgecolors="white",linewidth=.8,zorder=3,label=legend if i==0 else None)
            dx,dy=displacements[portfolio][i]
            ax.annotate(label,(x,y),xytext=(dx,dy),textcoords="offset points",ha="right" if dx<0 else "left",fontsize=9,color=color)
    ax.set(xlim=(2.25,5.2),ylim=(46.5,76.5),xlabel="Executable five-minute entries per Nairobi trading weekday",ylabel="Net-winning completed outcomes (%)")
    ax.set_title("Five-minute subscriber outcomes on ordered quotes",loc="left",fontweight="bold",pad=12)
    ax.spines[["top","right"]].set_visible(False)
    ax.legend(loc="upper left",frameon=False,fontsize=9)
    fig.savefig(OUT/"qualification.png",dpi=160)
    plt.close(fig)


if __name__=="__main__":
    main()

