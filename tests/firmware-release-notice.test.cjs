'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');const {olderVersion}=require('../firmware-release-notice.js');
test('v0.42.11 standard recommends migration from older versions only',()=>{for(const v of ['v0.41','v0.41.9','v0.41.12','v0.36','v0.42','v0.42.0','v0.42.1','v0.42.2','v0.42.10','v0.41.100'])assert.equal(olderVersion(v),true,v);for(const v of ['v0.42.11','0.42.11','v0.42.12','v0.43','—',null,'unknown'])assert.equal(olderVersion(v),false,String(v))});
