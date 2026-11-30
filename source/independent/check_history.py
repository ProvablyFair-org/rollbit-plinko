#!/usr/bin/env python3
"""Check the documented transcriptions of Rollbit's dated tables against the 2026 configuration."""
from pathlib import Path
from fractions import Fraction
from math import comb
import hashlib, json, sys

if not __debug__:raise RuntimeError('Run without -O: this checker uses assertions.')
ROOT=Path(__file__).resolve().parents[2]
WRITE='--write' in sys.argv
assert all(a=='--write' for a in sys.argv[1:])
cfg=json.loads((ROOT/'raw/configurations/config-27nov-capture-row-2.json').read_text(),parse_float=Fraction)
boards={b['name']:b for b in cfg}
records=json.loads((ROOT/'evidence/history/transcriptions.json').read_text())['records']
F=lambda v:Fraction(str(v))
def rtp(n,ms):return sum(Fraction(comb(n,k),2**n)*m for k,m in enumerate(ms))
results=[]
for r in records:
    source=(ROOT/r['source_file']).read_bytes()
    assert hashlib.sha256(source).hexdigest()==r['source_sha256'],r['source_file']
    b=boards[r['board']];n=b['rows'];today=[F(m) for m in b['multipliers']]
    read=r['multipliers'];assert len(read)==n+1,r['id']
    blurred={c['slot']:c for c in r.get('blurred',[])}
    settled=[];unresolved=[]
    for k,v in enumerate(read):
        if k not in blurred:
            assert v is not None and F(v)==today[k],(r['id'],k);continue
        c=blurred[k];assert today[k] in [F(x) for x in c['reads_as']],(r['id'],k)
        m=c['resolved_by_mirror_slot']
        if m is not None:
            # Plinko tables are symmetric: a clear mirror slot settles a blurred value.
            assert m==n-k and m not in blurred and F(v)==F(read[m])==today[k],(r['id'],k);settled.append(k)
        else:
            assert v is None and n-k in blurred and blurred[n-k]['resolved_by_mirror_slot'] is None,(r['id'],k);unresolved.append(k)
    if r['method']=='literal in archived application bundle':
        assert r['literal'] in source.decode(),r['id']
    item={'id':r['id'],'source_file':r['source_file'],'board':r['board'],
          'status':'match' if not unresolved else 'match apart from one blurred mirror pair',
          'values_read_as_today':n+1-len(settled)-len(unresolved),'blurred_values_settled_by_mirror':len(settled),'blurred_values_unresolved':len(unresolved)}
    if not unresolved:
        q=rtp(n,today);item.update({'rtp_fraction':str(q),'rtp_percent':float(100*q)})
    else:
        options=sorted({F(x) for x in blurred[unresolved[0]]['reads_as']})
        qs=[rtp(n,[o if k in unresolved else today[k] for k in range(n+1)]) for o in options]
        item['rtp_percent_range']=[float(100*min(qs)),float(100*max(qs))]
    results.append(item)
video=[x for x in results if x['source_file'].startswith('evidence/2023-video/')]
assert len(video)==30 and len({x['board'] for x in video})==30
video_match=[x for x in video if x['status']=='match']
core=[x for x in video_match if boards[x['board']]['risk']>1]
assert len(core)==21 and len(video_match)==28
inventory=json.loads((ROOT/'evidence/2023-video/frame_inventory.json').read_text())
assert len(inventory)==30
for f in inventory:
    assert hashlib.sha256((ROOT/'evidence/2023-video'/f['file']).read_bytes()).hexdigest()==f['sha256']
mp4=json.loads((ROOT/'evidence/2023-video/video_provenance.json').read_text())
assert hashlib.sha256((ROOT/'evidence/2023-video/Rollbit_Plinko_Official_Video_2023-01-25.mp4').read_bytes()).hexdigest()==mp4['sha256']
out={'scope':'All 30 boards in the January 2023 video are transcribed. 28 match the 2026 configuration value for value, including all 21 Medium, High and Extreme tables; '
              'where the video blurs a 6, 8 or 9, the clear mirror slot settles the value. Low 12 and Low 15 each keep one mirror pair blurred on both sides, '
              'consistent with the 2026 values. The 2022 and 2024 sources are checked individually. These are dated observations, not a record of every day in between.',
     'video_boards_transcribed':len(video),'video_boards_matching':len(video_match),'video_medium_high_extreme_matching':len(core),
     'video_frames_hashed':len(inventory),'comparisons':results}
text=json.dumps(out,indent=2)+'\n'; p=ROOT/'analysis/historical-comparison.json'
if WRITE:p.write_text(text)
else:assert p.read_text()==text,'historical-comparison.json differs'
print(f'HISTORICAL CHECK PASSED: {len(results)} table comparisons; all 30 boards in the January 2023 video transcribed, '
      f'{len(video_match)} match value for value ({len(core)} of 21 Medium, High and Extreme); original MP4 and 30 frame hashes.')
