'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('verification start and resume retain a visible gap and responsive wrapping',()=>{
 const css=read('verification-guide.css');
 assert.match(css,/#arResumeVerification\{margin-inline-end:12px;max-width:calc\(100% - 12px\)\}/);
 assert.match(css,/#arStart\{max-width:100%;white-space:normal;overflow-wrap:anywhere;margin-block-end:8px/);
 assert.match(css,/#arStart\{display:block;width:100%;max-width:100%;margin-inline-end:0\}/);
 assert.ok(read('archive.js').includes("$('arStart').before(resumeButton)"));
 assert.ok(read('index.html').includes('verification-guide.css?v=0.7.506'));
});
