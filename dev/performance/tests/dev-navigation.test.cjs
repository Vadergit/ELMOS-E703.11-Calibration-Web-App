'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
test('DEV link is available only in settings help and tools',()=>{
 const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
 assert.equal((html.match(/href="dev\/"/g)||[]).length,1);
 assert.match(html,/<a id="devVersionLink" href="dev\/" class="settings-resource-link"/);
 assert.doesNotMatch(html,/automationDevLink|elmos-automation-dev\/|>DEV ↗<\/a>/);
 assert.match(html,/Hilfen &amp; Tools[\s\S]*?id="devVersionLink"/);
});
