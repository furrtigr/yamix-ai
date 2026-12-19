// Yamix Tools API — Central Entry Point
// Adding a new tool requires only creating a module with { name, description, parameters, execute }
// and adding it to BUILTIN_TOOLS below.

import { createToolRegistry } from './registry.js';
import { createToolSandbox } from './sandbox.js';
import { calculatorTool } from './calculator.js';
import { dateTimeTool } from './datetime.js';
import { textAnalyzerTool } from './text-analyzer.js';
import { jsonFormatterTool } from './json-formatter.js';
import { webSearchTool } from './web-search.js';
import { scratchpadTool, getScratchpadIndex, resetScratchpad } from './scratchpad.js';
import { pageReaderTool } from './page-reader.js';

export const TOOLS_API_VERSION = '1.91';

export const BUILTIN_TOOLS = Object.freeze([
  calculatorTool,
  dateTimeTool,
  textAnalyzerTool,
  jsonFormatterTool,
  webSearchTool,
  scratchpadTool,
  pageReaderTool,
]);

export { getScratchpadIndex, resetScratchpad };

// Singleton default registry & isolated sandbox for Cloudflare Pages Functions
export const defaultRegistry = createToolRegistry(BUILTIN_TOOLS);
export const defaultSandbox = createToolSandbox({
  allowedPermissions: ['pure', 'time', 'network'],
  maxOutputChars: 8000,
  maxTimeoutMs: 5000,
});

export {
  createToolRegistry,
  createToolSandbox,
};
export {
  planAutoToolCalls,
  parseModelToolCalls,
  stripToolCallTags,
  parseAskUserPayload,
  stripAskUserTags,
  toToolPills,
  formatToolResultsForModel,
  runToolOrchestrator,
  runAgentToolLoop,
} from './orchestrator.js';
