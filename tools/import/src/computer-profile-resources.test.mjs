import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resourceInterval,createProfileResourceMeter} from './computer-profile-resources.mjs';
test('normalizes CPU and wall time independently and handles an empty interval',()=>{
 assert.deepEqual(resourceInterval({cpuUs:1000,elapsedMs:10},{cpuUs:501000,elapsedMs:1010},10),{decisions:10,cpuMs:500,elapsedMs:1000,cpuMsPerDecision:50,elapsedMsPerDecision:100});
 assert.equal(resourceInterval({cpuUs:0,elapsedMs:0},{cpuUs:5,elapsedMs:2},0).cpuMsPerDecision,null);
});
test('retains sampled memory peaks and rejects decreasing decision counts',()=>{
 const meter=createProfileResourceMeter(), a=meter.checkpoint(5),b=meter.checkpoint(10);
 assert.equal(b.interval.decisions,5); assert.equal(b.cumulative.decisions,10);
 assert.ok(b.sampledPeakHeapUsedBytes>=a.sampledPeakHeapUsedBytes);
 assert.ok(b.sampledPeakRssBytes>=a.sampledPeakRssBytes);
 assert.ok(b.cumulative.cpuMs>=a.cumulative.cpuMs);
 assert.throws(()=>meter.checkpoint(9));
});
