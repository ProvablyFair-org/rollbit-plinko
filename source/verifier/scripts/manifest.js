#!/usr/bin/env node
'use strict';
const fs=require('fs'), path=require('path'), crypto=require('crypto');
const ROOT=path.resolve(__dirname,'../../..');
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,f))).digest('hex');
const walk=d=>fs.readdirSync(path.join(ROOT,d),{withFileTypes:true}).flatMap(e=>{
  if(['node_modules','__pycache__','.DS_Store'].includes(e.name))return [];
  const p=d?d+'/'+e.name:e.name;return e.isDirectory()?walk(p):[p];
}).sort();
const files=walk('').filter(f=>!['manifest.json','SHA256SUMS.txt'].includes(f));
const role=f=>f.startsWith('evidence/')?'preserved source or documented evidence derivative'
 :f.startsWith('source/')?'reproduction or historical collection code'
 :f.startsWith('raw/capture/')?'unchanged final recorder export'
 :f.startsWith('raw/')?'raw source or lossless split of recorder export'
 :/^(analysis|normalized|sessions)\//.test(f)?'recomputed result':'publication documentation';
const manifest={package:'rollbit-plinko-evidence',release_date_utc:'2026-11-30',
 game:'Rollbit Plinko',session_date_utc:'2026-11-27',collection_plan:'50 single balls per Normal setting and 100 per Extreme setting, followed by documented settlement checks',
 inputs:{capture:'raw/capture/rollbit-plinko-capture-1795793799209.json',events:'raw/events.ndjson',config:'raw/configurations/plinko-config-2026-11-15.response-body.json'},
 reproduction:{node:'npm run setup && npm run build && npm test',python:'python3 source/independent/check.py',history:'python3 source/independent/check_history.py'},
 licenses:{code:'MIT',original_data_and_text:'CC BY 4.0',third_party_material:'Rights retained by the original owners; see LICENSE'},
 redaction:'Raw account and balance identifiers stay where the proofs and the ledger need them. No credentials are included. Other players\' chat is removed from the walkthrough screenshots and page text, and from the saved verifier page text.',
 files:files.map(f=>({path:f,bytes:fs.statSync(path.join(ROOT,f)).size,sha256:sha(f),role:role(f)}))};
fs.writeFileSync(path.join(ROOT,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
fs.writeFileSync(path.join(ROOT,'SHA256SUMS.txt'),files.concat('manifest.json').sort().map(f=>`${sha(f)}  ${f}`).join('\n')+'\n');
console.log(`Manifest: ${files.length} files; SHA256SUMS: ${files.length+1} entries; one final session capture.`);
