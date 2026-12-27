import { createExtractor } from '../../src/core/extract/index.ts';
import { describeScenarios } from './scenarios.ts';

// The same scenarios as with the fake engine: the indexer must not depend on which engine produced the facts.
describeScenarios('tree-sitter', createExtractor);
