import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const js=ts.transpileModule(readFileSync('src/lib/caption-presentation.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const {CaptionPresentation}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const p=new CaptionPresentation();
const cue=(text,original,final_=false)=>({text,original,final_,translating:true});
// Source-only partial before any translation: bilingual remains empty (no mismatch).
p.push(cue('','A'));assert.equal(p.view(true).text,'');assert.equal(p.view(true).original,'');
// Live paired partial (both original + translation present): shows IMMEDIATELY (low latency!).
p.push(cue('partial A','A'));assert.equal(p.view(true).text,'partial A');assert.equal(p.view(true).original,'A');assert.equal(p.view(false).text,'partial A');
// Finalized pair replaces live pair cleanly.
p.push(cue('translation A','source A',true));assert.equal(p.view(true).text,'translation A');assert.equal(p.view(true).original,'source A');
// Next utterance starts with source-only: NEVER mixes new source B with old translation A!
p.push(cue('','source B'));assert.equal(p.view(true).original,'source A');assert.equal(p.view(true).text,'translation A');assert.equal(p.view(false).text,'translation A');
// As soon as partial translation B arrives paired with source B, both update immediately.
p.push(cue('partial B','source B'));assert.equal(p.view(true).text,'partial B');assert.equal(p.view(true).original,'source B');assert.equal(p.view(false).text,'partial B');
p.push(cue('translation B','source B',true));assert.equal(p.view(true).text,'translation B');assert.equal(p.view(true).original,'source B');
// Orphan translation without original does not corrupt bilingual pair.
p.push(cue('orphan translation','',true));assert.equal(p.view(true).text,'translation B');assert.equal(p.view(true).original,'source B');
// Snapshot restore preserves paired state and updates immediately if partial is already paired.
p.restore({translating:true,paired:cue('translation B','source B',true),caption:cue('','source C')});assert.equal(p.view(true).original,'source B');assert.equal(p.view(true).text,'translation B');
p.restore({translating:true,paired:cue('translation B','source B',true),caption:cue('partial C','source C')});assert.equal(p.view(true).original,'source C');assert.equal(p.view(true).text,'partial C');assert.equal(p.view(false).text,'partial C');
// Source-only live mode displays immediately without original row.
p.push({text:'source only live',original:'',final_:false,translating:false});assert.equal(p.view(true).text,'source only live');assert.equal(p.view(true).original,'');
p.clear();assert.equal(p.view(true).text,'');assert.equal(p.view(true).original,'');
console.log('PASS bilingual presentation: instant live paired bilingual, no source/target mismatch, final pair, orphan protection, snapshot, source-only, reset');
