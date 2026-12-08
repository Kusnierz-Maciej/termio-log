// Before every test file: the Demo logger downloads without its pause (app/demo.ts demoTiming),
// so tests that download from Demo stay quick.
import { demoTiming } from '../src/app/demo';

demoTiming.streamDelayMs = 0;
