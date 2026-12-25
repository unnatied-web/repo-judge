import { describe, expect, it } from 'vitest';
import { analyzeFilesComplexityAsync } from '../src/lib/dsa/astComplexity';
import type { SourceFile } from '../src/lib/types';

describe('Tree-sitter WASM AST complexity (Python & Java)', () => {
  it('parses Python via real WASM AST and ignores keywords inside docstrings', async () => {
    const pyFile: SourceFile = {
      path: 'ai_engine/pipeline.py',
      language: 'py',
      lineCount: 16,
      content: [
        'def evaluate(items, strict):',
        '    """',
        '    if fake and fake or fake:',
        '        for x in range(10):',
        '            pass',
        '    """',
        '    for item in items:',
        '        if item > 0 and strict:',
        '            try:',
        '                val = item if item < 10 else 10',
        '            except ValueError:',
        '                val = 0',
        '        elif item < 0:',
        '            val = -1',
        '    return items',
      ].join('\n'),
    };

    const [result] = await analyzeFilesComplexityAsync([pyFile]);
    expect(result.analysisMode).toBe('ast');
    // Base(1) + for(1) + if(1) + and(1) + ternary(1) + except(1) + elif(1) = 7
    expect(result.cyclomaticComplexity).toBe(7);
    // for -> if -> try = depth 3 (elif does not increase nesting)
    expect(result.maxNestingDepth).toBe(3);
  });

  it('parses Java via real WASM AST and handles else-if without extra nesting', async () => {
    const javaFile: SourceFile = {
      path: 'src/QuizEngine.java',
      language: 'java',
      lineCount: 18,
      content: [
        'public class QuizEngine {',
        '  public int score(int[] vals, boolean bonus) {',
        '    int total = 0;',
        '    for (int v : vals) {',
        '      if (v > 10 && bonus) {',
        '        total += v > 20 ? 2 : 1;',
        '      } else if (v > 0) {',
        '        total += 1;',
        '      }',
        '    }',
        '    return total;',
        '  }',
        '}',
      ].join('\n'),
    };

    const [result] = await analyzeFilesComplexityAsync([javaFile]);
    expect(result.analysisMode).toBe('ast');
    // Base(1) + enhanced_for(1) + if(1) + &&(1) + ternary(1) + else-if(1) = 6
    expect(result.cyclomaticComplexity).toBe(6);
    // enhanced_for -> if = depth 2 (class & method braces do not distort nesting)
    expect(result.maxNestingDepth).toBe(2);
  });
});
