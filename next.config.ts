import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['web-tree-sitter'],
  outputFileTracingIncludes: {
    '/api/**': [
      './node_modules/web-tree-sitter/tree-sitter.wasm',
      './node_modules/tree-sitter-wasms/out/tree-sitter-python.wasm',
      './node_modules/tree-sitter-wasms/out/tree-sitter-java.wasm',
    ],
  },
};

export default nextConfig;
