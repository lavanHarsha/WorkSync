import { readFileSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const readme = resolve(root, 'README.md');

// Match inline destinations and reference definitions, including angled paths with spaces.
const destination = '(<[^>\\r\\n]*>|(?:\\\\.|[^\\s()\\\\]|\\((?:\\\\.|[^\\s()\\\\])*\\))+)';
const inlineLink = new RegExp('\\]\\([ \\t]*' + destination, 'g');
const referenceLink = new RegExp('^ {0,3}\\[[^\\]]+\\]:[ \\t]*' + destination, 'g');
const localFileUri = /<(file:[^>]+)>/gi;
const inlineCode = /(?<!\x60)(\x60+)(?!\x60).*?\1(?!\x60)/g;

function markdownLines(markdown) {
  let fence;
  const withoutComments = markdown.replace(/<!--[\s\S]*?(?:-->|$)/g, text => text.replace(/[^\r\n]/g, ' '));
  return withoutComments.split(/\r?\n/).map(line => {
    const opening = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (opening?.[1][0] === fence[0] && opening[1].length >= fence.length && !opening[2].trim()) {
        fence = undefined;
      }
      return '';
    }
    if (opening) {
      fence = opening[1];
      return '';
    }
    return /^(?: {4}|\t)/.test(line) ? '' : line;
  });
}

function headingAnchors(markdown) {
  const anchors = new Set();
  const lines = markdownLines(markdown);
  for (const [index, line] of lines.entries()) {
    const atx = /^ {0,3}#{1,6}\s+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line)?.[1];
    const setext = line.trim() && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[index + 1] ?? '') ? line : '';
    const heading = atx ?? setext;
    if (!heading) continue;
    const base = heading
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replaceAll(' ', '-');
    let slug = base;
    for (let suffix = 1; anchors.has(slug); suffix++) slug = base + '-' + suffix;
    anchors.add(slug);
  }
  for (const line of lines) {
    for (const anchor of line.matchAll(/<a\b[^>]*\b(?:id|name)\s*=\s*["']([^"']+)["']/gi)) {
      anchors.add(anchor[1]);
    }
  }
  return anchors;
}

function linkTargets(line) {
  const text = line.replace(inlineCode, '');
  const targets = [...text.matchAll(inlineLink), ...text.matchAll(referenceLink), ...text.matchAll(localFileUri)]
    .map(match => match[1].replace(/^<|>$/g, ''));
  for (const tag of text.matchAll(/<(?:a|img|source|video|audio)\b[^>]*>/gi)) {
    for (const attribute of tag[0].matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) {
      targets.push(attribute[1]);
    }
  }
  return targets;
}

const anchorsByFile = new Map();
function checkTarget(target) {
  if (/^file:/i.test(target) || /^[a-z]:[\\/]/i.test(target)) return 'Use a repository-relative path';
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return;

  const hash = target.indexOf('#');
  const rawPath = (hash < 0 ? target : target.slice(0, hash)).split('?')[0];
  const fragment = hash < 0 ? '' : decodeURIComponent(target.slice(hash + 1));
  const pathname = decodeURIComponent(rawPath.replace(/\\([()[\]\\])/g, '$1'));
  if (/^file:|\\/i.test(pathname)) return 'Use a repository-relative path with forward slashes';
  let file = !pathname ? readme : pathname.startsWith('/') ? resolve(root, '.' + pathname) : resolve(dirname(readme), pathname);
  const location = relative(root, file);
  if (location === '..' || location.startsWith('..' + sep) || isAbsolute(location)) return 'Path leaves the repository';

  const targetStat = statSync(file, { throwIfNoEntry: false });
  if (!targetStat) return 'Target does not exist';
  if (!fragment) return;
  if (targetStat.isDirectory()) file = resolve(file, 'README.md');
  if (!['.md', '.markdown'].includes(extname(file).toLowerCase())) return;
  if (!anchorsByFile.has(file)) anchorsByFile.set(file, headingAnchors(readFileSync(file, 'utf8')));
  if (!anchorsByFile.get(file).has(fragment)) return 'Markdown anchor does not exist';
}

const markdown = readFileSync(readme, 'utf8');
anchorsByFile.set(readme, headingAnchors(markdown));
let failures = 0;
for (const [index, line] of markdownLines(markdown).entries()) {
  for (const target of linkTargets(line)) {
    let issue;
    try {
      issue = checkTarget(target);
    } catch (error) {
      issue = error instanceof URIError ? 'Invalid URL encoding' : 'Target could not be read';
    }
    if (!issue) continue;
    console.error('README.md:' + (index + 1) + ' ' + issue + ' (' + target + ')');
    failures++;
  }
}

if (failures) process.exitCode = 1;
else console.log('README local links, image paths, and Markdown anchors passed.');
