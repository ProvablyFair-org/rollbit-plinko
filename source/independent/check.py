#!/usr/bin/env python3
"""Independent check of the captured session. Reads raw data; does not wager.

VRF equations follow roaminro/ecvrf v0.2.0's published draft-05 secp256k1
implementation. This Python checker is separate from the package's Node code.
Source: https://github.com/roaminro/ecvrf/blob/main/src/index.ts
Vector: https://github.com/roaminro/ecvrf/blob/main/tests/test.spec.ts
"""
from pathlib import Path
from decimal import Decimal
from fractions import Fraction
from math import comb, floor
from bisect import bisect_left
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib, json, re, time, sys

if not __debug__:
    raise RuntimeError("Run without -O: this checker uses assertions.")
WRITE = "--write" in sys.argv
if any(x not in ["--write"] for x in sys.argv[1:]):
    raise SystemExit("usage: python3 source/independent/check.py [--write]")

BASE=Path(__file__).resolve().parent
ROOT=BASE.parent.parent
P=2**256-2**32-977
N=0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
G=(0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798,
   0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8)
def add(a,b):
    if a is None:return b
    if b is None:return a
    x,y=a; X,Y=b
    if x==X and (y+Y)%P==0:return None
    slope=((3*x*x)*pow(2*y,-1,P) if a==b else (Y-y)*pow((X-x)%P,-1,P))%P
    xx=(slope*slope-x-X)%P
    return xx,(slope*(x-xx)-y)%P
def mul(k,a):
    r=None
    while k:
        if k&1:r=add(r,a)
        a=add(a,a);k>>=1
    return r
def neg(a):return None if a is None else (a[0],(-a[1])%P)
def encode(a):
    assert a is not None
    return bytes([2+(a[1]&1)])+a[0].to_bytes(32,'big')
def decode(b):
    assert len(b)==33 and b[0] in [2,3]
    x=int.from_bytes(b[1:],'big');assert x<P
    yy=(x*x*x+7)%P;y=pow(yy,(P+1)//4,P)
    assert y*y%P==yy
    if y&1!=b[0]&1:y=P-y
    return x,y
def verify(key,proof,message):
    key=bytes.fromhex(key); pi=bytes.fromhex(proof)
    assert len(pi)==81
    Y=decode(key); gamma=decode(pi[:33]);c=int.from_bytes(pi[33:49],'big');s=int.from_bytes(pi[49:],'big')
    assert s<N
    H=None
    for ctr in range(256):
        h=hashlib.sha256(b'\xfe\x01'+key+message+bytes([ctr])).digest()
        try:H=decode(b'\x02'+h);break
        except AssertionError:pass
    assert H is not None
    U=add(mul(s,G),neg(mul(c,Y)));V=add(mul(s,H),neg(mul(c,gamma)))
    challenge=hashlib.sha256(b'\xfe\x02'+b''.join(encode(p) for p in [H,gamma,U,V])).digest()[:16]
    assert int.from_bytes(challenge,'big')==c
    return hashlib.sha256(b'\xfe\x03'+encode(gamma)).hexdigest()

vector_proof='031f4dbca087a1972d04a07a779b7df1caa99e0f5db2aa21f3aecc4f9e10e85d08748c9fbe6b95d17359707bfb8e8ab0c93ba0c515333adcb8b64f372c535e115ccf66ebf5abe6fadb01b5efb37c0a0ec9'
vector_key=encode(mul(int('c9afa9d845ba75166b5c215767b1d6934e50c3db36e89b127b8a622b120f6721',16),G)).hex()
assert verify(vector_key,vector_proof,b'sample')=='612065e309e937ef46c2ef04d5886b9c6efd2991ac484ec64a9b014366fc5d81'
try:verify(vector_key,vector_proof,b'wrong-message')
except AssertionError:pass
else:raise AssertionError('Wrong-message negative control accepted')
print('Independent VRF positive vector and wrong-message rejection passed',flush=True)

def load(s):return json.loads(s,parse_float=Decimal)
def q(v):return Fraction(str(v))
events=[load(line) for line in (ROOT/'raw/events.ndjson').read_text().splitlines() if line]
config_events=[r for r in events if r['kind']=='http' and r['url'].endswith('/public/games/plinko/config')]
assert config_events
config_bytes=config_events[0]['res']['text'].encode()
cfg=load(config_bytes);boards={b['name']:b for b in cfg}
assert len(boards)==30
assert (ROOT/'raw/configurations/plinko-config-2026-11-15.response-body.json').read_bytes()==config_bytes
assert len(config_events)==2 and all(r['status']==200 and r['res']['text'].encode()==config_bytes for r in config_events)
http=lambda e,s:e['kind']=='http' and e['url'].endswith(s)
requests=[r for r in events if http(r,'/private/games/plinko') and r['method']=='POST']
assert len(requests)==1686 and all(r['status']==200 for r in requests)
assert all(a['t_done']<=b['t'] for a,b in zip(requests,requests[1:]))
keys=[r for r in events if http(r,'/public/games/pf/publickey')]
keyset={r['res']['text'].strip().removeprefix('0x') for r in keys};assert len(keyset)==1
key=next(iter(keyset));assert min(r['t_done'] for r in keys)<requests[0]['t']
nonce={};nonce_conflicts=[]
for r in events:
    records=[]
    if r['kind']=='ws' and r.get('channel')=='nonces':records=[r['msg']['content']]
    elif http(r,'/private/user/pf/nonces'):records=load(r['res']['text'])
    for c in records:
        if c.get('game')!='rollbit:plinko':continue
        n=int(c['nonce'])
        if n in nonce and any(nonce[n][k]!=c[k] for k in ['request','proof','random','bet','win','ts','game']):nonce_conflicts.append(n)
        nonce[n]=c
assert not nonce_conflicts and sorted(nonce)==list(range(1,1687))

seen={};rounds=[];request_totals=[];proof_ok=0;path_ok=0;multiplier_ok=0;float_ok=0;stake_ok=0
exact_short=[];floor_short=[];second_resolution_only=0
seed_counter=Counter();capture_fields=Counter();started=time.monotonic()
for ri,r in enumerate(requests,1):
    req=load(r['req']['body']);answer=load(r['res']['text']);balls=[]
    for b in answer['balls']:
        if b['wager_id'] in seen:
            assert all(seen[b['wager_id']][k]==b[k] for k in ['path','multiplier','bet','win','board_name','estimated_balance'])
        else:seen[b['wager_id']]=b;balls.append(b)
    assert len(balls)==int(req['n'])
    rec=nonce[ri];parts=rec['request'].split('|');assert len(parts)==4 and parts[1]=='rollbit:plinko' and int(parts[2])==ri
    seed_counter[parts[3]]+=1
    assert verify(key,rec['proof'],rec['request'].encode())==rec['random'];proof_ok+=1
    ts=datetime.fromisoformat(rec['ts'].replace('Z','+00:00')).timestamp()*1000
    assert floor(r['t']/1000)*1000<=ts<=r['t_done']
    second_resolution_only+=ts<r['t']
    bs=sum(q(b['bet']) for b in balls);bw=sum(q(b['win']) for b in balls)
    assert bs==q(req['wager'])*int(req['n'])==q(rec['bet']) and bw==q(rec['win'])
    request_totals.append((bs,bw))
    for bi,b in enumerate(balls):
        board=boards[b['board_name']];assert b['board_name']==req['board'] and q(b['bet'])==q(req['wager']);stake_ok+=1
        n=int(board['rows'])
        p=''.join('+' if int.from_bytes(hashlib.blake2b(f"{rec['random']}-{bi}-{j}".encode(),digest_size=32).digest()[:8],'little')/(2**64-1)>.5 else '-' for j in range(n))
        assert p==b['path'];path_ok+=1
        m=q(board['multipliers'][p.count('+')]);assert m==q(b['multiplier']);multiplier_ok+=1
        exact=q(b['bet'])*m;paid=q(b['win']);floored=Fraction(floor(float(b['bet'])*float(m)*100),100)
        assert paid==floored;float_ok+=1
        item={'request':ri,'ball':bi,'board':b['board_name'],'stake':str(b['bet']),'multiplier':str(b['multiplier']),'exact':str(exact),'paid':str(paid),'shortfall':str(exact-paid)}
        if exact>paid:exact_short.append(item)
        if Fraction((exact*100).numerator//(exact*100).denominator,100)>paid:floor_short.append(item)
        rounds.append((ri,req,b))
    if ri%400==0:print(f'Independently verified {ri}/1686 proofs and their balls',flush=True)
assert len(rounds)==1740

first=rounds[0][2];opening=q(first['estimated_balance'])+q(first['bet']);ledger=[];bal=opening
for stake,win in request_totals:bal+=win-stake;ledger.append(bal)
updates=[e for e in events if e['kind']=='ws' and e.get('channel')=='balanceupdate'];times=[r['t'] for r in requests]
covered=set();balance_ids={load(r['req']['body'])['balance'] for r in requests};assert len(balance_ids)==1
for e in updates:
    k=bisect_left(times,e['t'])-1
    assert k>=0 and q(e['msg']['amount'])==ledger[k]
    assert e['msg']['balance_id'] in balance_ids
    covered.add(k+1)
assert len(updates)==1679 and len(covered)==1679
coverage=Counter();slots=defaultdict(set)
for ri,req,b in rounds:
    if req['n']==1 and q(req['wager'])==Fraction(1,10):coverage[b['board_name']]+=1
    slots[b['board_name']].add(b['path'].count('+'))
assert all(coverage[b['name']]==(50 if b['risk']<=3 else 100) for b in cfg)
table=[]
for b in cfg:
    n=int(b['rows']);rtp=sum(comb(n,k)*q(m) for k,m in enumerate(b['multipliers']))/2**n
    effective=sum(comb(n,k)*Fraction(floor(.1*float(m)*100),100) for k,m in enumerate(b['multipliers']))/2**n/Fraction(1,10)
    table.append({'board':b['name'],'rtp_fraction':str(rtp),'rtp_percent':float(100*rtp),'at_0_10_fraction':str(effective),'at_0_10_percent':float(100*effective)})
expected=json.loads((ROOT/'analysis/theoretical-rtp.json').read_text())['boards']
for a,b in zip(table,expected):
    assert a['board']==b['name'] and Fraction(a['rtp_fraction'])==Fraction(b['rtp_fraction'])
    assert Fraction(a['at_0_10_fraction'])==Fraction(b['at_stake_0_10_with_observed_rounding']['rtp_fraction'])
# Rollbit's published Verification Example pays a drop as floor(sum(wager*multiplier)*1e2)/1e2.
verifier=json.loads((ROOT/'evidence/verifier/verifier.json').read_text())
assert any('math.floor(sum([wager * x["multiplier"] for x in results]) * 1e2) / 1e2' in c for c in verifier['code'])
cents=lambda f:'%.2f'%(Decimal(f.numerator)/Decimal(f.denominator))
by_request=defaultdict(list)
for ri,req,b in rounds:by_request[ri].append((req,b))
published={'single_ball_requests':0,'single_ball_requests_equal':0,'multi_ball_requests':[]}
for ri in sorted(by_request):
    items=by_request[ri];req=items[0][0];wager=float(req['wager'])
    total=floor(sum([wager*float(b['multiplier']) for _,b in items])*1e2)/1e2
    formula=Fraction('%.2f'%total);paid=sum((q(b['win']) for _,b in items),Fraction(0))
    if len(items)==1:
        published['single_ball_requests']+=1;published['single_ball_requests_equal']+=formula==paid
    else:
        published['multi_ball_requests'].append({'request':ri,'board':req['board'],'stake':str(req['wager']),'balls':len(items),'published_formula_total':'%.2f'%total,'paid':cents(paid),'paid_less_than_formula':paid<formula})
published['multi_ball_requests_paid_less']=sum(x['paid_less_than_formula'] for x in published['multi_ball_requests'])
assert published['single_ball_requests']==published['single_ball_requests_equal']==1680
assert len(published['multi_ball_requests'])==6 and published['multi_ball_requests_paid_less']==3
# Rollbit's in-game verification panel for nonce 1687 (a bet placed after the session): check its proof.
exhibit=(ROOT/'evidence/verifier/in-game-verification-nonce-1687.txt').read_text()
ex={k:re.search(r"const %s = '([^']+)'"%k,exhibit).group(1) for k in ['publicKey','request','random','proof']}
ex_parts=ex['request'].split('|')
assert ex['publicKey']==key and ex_parts[0]==nonce[1]['request'].split('|')[0] and ex_parts[1]=='rollbit:plinko' and int(ex_parts[2])==1687
assert verify(ex['publicKey'],ex['proof'],ex['request'].encode())==ex['random']
whole=[x for x in exact_short if (Fraction(x['exact'])*100).denominator==1]
fractional=[x for x in exact_short if (Fraction(x['exact'])*100).denominator!=1]
results={'input':'raw/events.ndjson','input_sha256':hashlib.sha256((ROOT/'raw/events.ndjson').read_bytes()).hexdigest(),'method':'Separate Python implementation: raw/events.ndjson parsing, draft-05 secp256k1 VRF, hashlib BLAKE2b, exact rational table/payout arithmetic and wallet ledger. Upstream positive vector and wrong-message negative control passed. Independent of the Node checker and its dependencies.','requests':len(requests),'balls':len(rounds),'vrf_proofs_passed':proof_ok,'paths_passed':path_ok,'multipliers_passed':multiplier_ok,'request_stakes_matched':stake_ok,'float_floor_payouts_matched':float_ok,'observed_wallet_updates_matched':len(updates),'requests_without_individual_update':sorted(set(range(1,1687))-covered),'main_board_allocation_met':len(coverage),'slots_observed':sum(map(len,slots.values())),'total_slots':sum(len(b['multipliers']) for b in cfg),'staked':str(sum(x[0] for x in request_totals)),'paid':str(sum(x[1] for x in request_totals)),'opening_balance_inferred':str(opening),'closing_balance':str(bal),'whole_cent_underpayments':len(whole),'whole_cent_underpayment_total':str(sum(Fraction(x['shortfall']) for x in whole)),'fractional_cent_truncations':len(fractional),'fractional_cent_truncation_total':str(sum(Fraction(x['shortfall']) for x in fractional)),'below_exact_decimal_floor_cases':len(floor_short),'second_precision_timestamps_before_exact_send':second_resolution_only,'seed_period_counts':dict(seed_counter),'table_calculations':table,'underpayment_cases':exact_short,'limits':['Currency display and account context come from the account screenshots (evidence/account/context.json), not from these event records.','Capture records are browser-side exports of the session.',"Rollbit's VRF output is fixed by its public key, the account id, the nonce and the client seed; nonces 1 to 1,686 have no gaps.",'The rounding findings are measured on this November 2026 session.']}
results['published_verifier_formula']=published
results['in_game_verification_exhibit']={'screenshot':'evidence/verifier/in-game-verification-nonce-1687.png','code':'evidence/verifier/in-game-verification-nonce-1687.txt','nonce':1687,'proof_verifies':True,'note':"Rollbit's in-game Randomness Verification panel for a bet placed on the same account after the 27 November session; not one of the 1,740 balls. The panel checks the random value only."}
assert len(whole)==95 and sum(Fraction(x['shortfall']) for x in whole)==Fraction(95,100)
assert len(fractional)==30 and sum(Fraction(x['shortfall']) for x in fractional)==Fraction(15,100)
assert len(floor_short)==95
results['materially_lower_medium_high_extreme_boards']=sum(Fraction(a['rtp_fraction'])<Fraction(99,100) for a,b in zip(table,cfg) if b['risk']!=1)
assert results['materially_lower_medium_high_extreme_boards']==21
results['strictly_below_99_percent_boards']=sum(Fraction(a['rtp_fraction'])<Fraction(99,100) for a in table)
output=ROOT/'analysis/independent-results.json'
rendered=json.dumps(results,indent=2)+'\n'
if WRITE:
    output.write_text(rendered)
else:
    assert output.read_text()==rendered, 'independent-results.json does not match recomputation'
    expected_files={p.relative_to(ROOT).as_posix() for p in ROOT.rglob('*') if p.is_file() and not any(x in p.parts for x in ['node_modules','__pycache__']) and p.name not in ['.DS_Store','SHA256SUMS.txt']}
    listed=set()
    for line in (ROOT/'SHA256SUMS.txt').read_text().splitlines():
        h,name=line.split(None,1);name=name.lstrip('*')
        assert name not in listed and not name.startswith('/') and '..' not in Path(name).parts
        assert hashlib.sha256((ROOT/name).read_bytes()).hexdigest()==h, 'checksum mismatch: '+name
        listed.add(name)
    assert listed==expected_files, 'checksum inventory differs from package files'
    print(f'{len(listed)} package checksums verified',flush=True)
print('INDEPENDENT CHECK PASSED',flush=True)
print(json.dumps({k:v for k,v in results.items() if k not in ['table_calculations','underpayment_cases','seed_period_counts','limits','method']},indent=2),flush=True)
