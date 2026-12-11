"""Matched management experiments. Hold each published entry and its risk unit fixed."""
import generation2
import generation3
import generation4
from strategies import mechanisms as hourly

FAMILIES = ("peer_acceptance","breadth_turn","prior_day_retest","auction_rejection_retest_deep",
            "peer_acceptance_retest_deep","premium_persistence")
def candidates():
    return [dict(family=f,width=w,hours=24,target=target,partial=first)
            for f in FAMILIES for w in (2.5,4.) for first,target in ((.5,2.),(1.,3.))]


def mechanisms(tape,store):
    all_rules={**hourly(tape),**generation2.mechanisms(tape),**generation3.mechanisms(tape),
               **generation4.mechanisms(tape,store)}
    return {key:v for key,v in all_rules.items() if key[0] in FAMILIES}
