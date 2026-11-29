import { createContext, useContext, useMemo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Words a product owner meets in the harness and may not know, each with one
 * plain sentence. The first time one appears in a piece of text it is
 * underlined, and pointing at it shows the sentence.
 */
export const TERMS: Record<string, string> = {
  'acceptance test': 'A test that checks one approved example from the outside, the way a user would meet it.',
  'acceptance tests': 'Tests that check the approved examples from the outside, the way a user would meet them.',
  'unit test': 'A small test of one piece of the code on its own.',
  'unit tests': 'Small tests, each of one piece of the code on its own.',
  lint: 'An automatic check for sloppy or risky ways of writing code.',
  'type check': 'An automatic check that the pieces of the code fit together, done without running it.',
  typecheck: 'An automatic check that the pieces of the code fit together, done without running it.',
  repository: 'The folder that holds the project with its whole history of changes.',
  branch: 'A separate line of work on the code, kept apart until it is ready.',
  'main branch': 'The official version of the project, where finished work ends up.',
  commit: 'One saved step in the history of the code.',
  merge: 'Adding finished work from a separate line of work into the official version.',
  merged: 'Added to the official version of the project.',
  'pull request': 'A proposal on GitHub to add a set of changes, where they can be reviewed first.',
  dependency: 'A piece of software written by someone else that the product uses.',
  dependencies: 'Pieces of software written by others that the product uses.',
  API: 'A way for one program to ask another to do something.',
  'API key': 'A secret code that lets a program use a paid or private service in your name.',
  endpoint: 'One address of a service that a program can send a request to.',
  frontend: 'The part of a product a person sees and touches.',
  backend: 'The part of a product that works out of sight: rules, data, connections.',
  DevOps: 'The work of building, checking and running software automatically.',
  sandbox: 'A fenced-off area in which a program runs, so it cannot reach the rest of the computer.',
  token: 'A piece of text as an AI model counts it; roughly three quarters of a word. Usage and cost are measured in them.',
  tokens: 'Pieces of text as an AI model counts them; about three quarters of a word each. Usage and cost are measured in them.',
  refactoring: 'Tidying the inside of the code without changing what the product does.',
  regression: 'Something that used to work and was broken by a later change.',
  specification: 'The agreed description of what the product must do.',
  'penetration test': 'An attempt to break into the product, to find weaknesses before someone else does.',
  'decision record': 'A short note of one big technical choice: what was chosen, what was rejected, and why.',
  ADR: 'A short note of one big technical choice: what was chosen, what was rejected, and why.',
  wireframe: 'A rough sketch of a screen that shows what is on it, not how it will look.',
  database: 'Where a product keeps information so it is still there next time.',
  cache: 'A temporary copy kept so something does not have to be fetched or worked out again.',
  'environment variable': 'A setting given to a program from outside, often used for keys and addresses.',
  CI: 'Automatic checks that run on a server every time the code changes.',
  deploy: 'To put a version of the product where real users can reach it.',
  rollback: 'Putting the previous version back after a new one causes trouble.',
  'rate limit': 'A cap on how much a service may be used in a period of time.',
  'usage limit': 'The cap on how much of an AI subscription can be used in a period of time.',
  worktree: 'A second working copy of the same project, so two pieces of work do not disturb each other.',
  'working copy': 'The folder of project files an agent actually edits.',
  stub: 'A stand-in for a real part of the system, used while testing.',
  mock: 'A stand-in for a real part of the system, used while testing.',
  timeout: 'A limit on how long something may take before it is given up.',
};

/** Extra terms from the project's own glossary. */
export const GlossaryContext = createContext<Record<string, string>>({});

/** Read "term: meaning" pairs out of a glossary written in Markdown, in the usual shapes. */
export function parseGlossary(markdown: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of markdown.split('\n')) {
    const m = /^\s*[-*]?\s*\*\*([^*]{2,40})\*\*\s*[:—–-]\s*(.{8,400})$/.exec(line) ?? /^\|\s*\*{0,2}([^|*]{2,40})\*{0,2}\s*\|\s*([^|]{8,400})\|/.exec(line);
    if (m && !/^(term|word|name|-+)$/i.test(m[1]!.trim())) out[m[1]!.trim()] = m[2]!.trim();
  }
  return out;
}

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Underline the first appearance of each known term and attach its explanation. Code, links and headings are left alone. */
function markTerms(terms: Record<string, string>) {
  const keys = Object.keys(terms).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return () => () => undefined;
  const lookup = new Map(keys.map((k) => [k.toLowerCase(), terms[k]!]));
  const pattern = new RegExp(`(?<![A-Za-z0-9-])(${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9-])`, 'i');
  return () => (tree: HastNode) => {
    const used = new Set<string>();
    const walk = (node: HastNode) => {
      if (!node.children || (node.type === 'element' && ['code', 'pre', 'a', 'abbr', 'h1', 'h2', 'h3', 'h4'].includes(node.tagName ?? ''))) return;
      const next: HastNode[] = [];
      for (const child of node.children) {
        if (child.type !== 'text' || !child.value) {
          walk(child);
          next.push(child);
          continue;
        }
        let rest = child.value;
        for (let guard = 0; guard < 8; guard++) {
          const m = pattern.exec(rest);
          if (!m) break;
          const key = m[1]!.toLowerCase();
          if (used.has(key)) {
            // Already explained once in this text: leave this one plain and look further on.
            next.push({ type: 'text', value: rest.slice(0, m.index + m[1]!.length) });
            rest = rest.slice(m.index + m[1]!.length);
            continue;
          }
          used.add(key);
          if (m.index > 0) next.push({ type: 'text', value: rest.slice(0, m.index) });
          next.push({ type: 'element', tagName: 'abbr', properties: { className: ['term'], title: lookup.get(key), tabIndex: 0 }, children: [{ type: 'text', value: m[1]! }] });
          rest = rest.slice(m.index + m[1]!.length);
        }
        if (rest) next.push({ type: 'text', value: rest });
      }
      node.children = next;
    };
    walk(tree);
  };
}

/** Markdown as the owner reads it: with technical terms explained on hover. */
export function Md({ children }: { children: string }) {
  const project = useContext(GlossaryContext);
  const plugin = useMemo(() => markTerms({ ...TERMS, ...project }), [project]);
  return <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[plugin as never]}>{children}</Markdown>;
}
