import { createFakeExtractor } from './fake-extractor.ts';
import { describeScenarios } from './scenarios.ts';

describeScenarios('fake', createFakeExtractor);
