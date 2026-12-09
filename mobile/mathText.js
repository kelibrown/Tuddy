// Keep the tutor's Markdown, but make its common LaTeX notation readable in text.
const sup = Object.fromEntries(Array.from('0123456789+-=()ni').map(
  (char, i) => [char, Array.from('⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ')[i]],
));
const sub = Object.fromEntries(Array.from('0123456789+-=()aehijklmnoprstuvx').map(
  (char, i) => [char, Array.from('₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ')[i]],
));
const symbols = {
  cdot: ' · ', times: ' × ', div: ' ÷ ', pm: '±', mp: '∓',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', to: '→', rightarrow: '→', infty: '∞',
  pi: 'π', theta: 'θ', alpha: 'α', beta: 'β', gamma: 'γ', lambda: 'λ',
  mu: 'μ', sigma: 'σ', phi: 'φ', Delta: 'Δ', delta: 'δ', partial: '∂',
  sum: '∑', prod: '∏', int: '∫', degree: '°', circ: '°',
  sin: 'sin', cos: 'cos', tan: 'tan', ln: 'ln', log: 'log', lim: 'lim',
  quad: '  ', qquad: '    ', left: '', right: '',
};
const style = new Set(['boxed', 'text', 'mathrm', 'mathbf', 'operatorname']);
const fractions = new Set(['frac', 'dfrac', 'tfrac']);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function group(text, start) {
  let first = start;
  while (first < text.length && /[ \t]/.test(text[first])) first += 1;
  if (text[first] !== '{') return null;
  let depth = 1;
  for (let i = first + 1; i < text.length; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '{') depth += 1;
    if (text[i] === '}' && --depth === 0) return { text: text.slice(first + 1, i), end: i + 1 };
  }
  return null;
}

function asOperand(text) {
  return /^[\p{L}\p{N}⁺⁻⁼⁽⁾]+$/u.test(text) ? text : '(' + text + ')';
}

function command(text, start, name, depth) {
  const end = start + name.length + 1;
  if (own(symbols, name)) return { text: symbols[name], end };
  if (!style.has(name) && !fractions.has(name) && name !== 'sqrt') return null;
  const first = group(text, end);
  if (!first || depth >= 12) return null;
  // Text inside \text{...} is prose, so underscores, asterisks, and code-like text stay intact.
  const part = name === 'text' ? first.text : math(first.text, depth + 1).trim();
  if (name === 'sqrt') return { text: '√(' + part + ')', end: first.end };
  if (!fractions.has(name)) return { text: part, end: first.end };
  const second = group(text, first.end);
  if (!second) return null;
  const denominator = math(second.text, depth + 1).trim();
  const fraction = asOperand(part) + '/' + asOperand(denominator);
  const after = text.slice(second.end);
  // A following coefficient, power, or factor must apply to the whole fraction.
  const adjacent = /^[ \t]*(?:[a-zA-Z\d(^_]|\\[a-zA-Z])/.test(after);
  const differential = (part === 'd' || part === '∂') && /^(?:d|∂)[a-zA-Z]$/.test(denominator) &&
    /^[ \t]*(?:[a-zA-Z\d(]|\\[a-zA-Z])/.test(after);
  return {
    text: differential ? fraction + (/^[ \t]/.test(after) ? '' : ' ') :
      adjacent ? '(' + fraction + ')' : fraction,
    end: second.end,
  };
}

function script(text, start, marker, depth) {
  const arg = group(text, start);
  const bare = /^[+-]?\d+|^[a-zA-Z]/.exec(text.slice(start));
  if (!arg && !bare) return null;
  const value = arg ? arg.text.trim() : bare[0];
  const end = arg ? arg.end : start + value.length;
  const map = marker === '^' ? sup : sub;
  if (value.length > 0 && Array.from(value).every(char => own(map, char))) {
    return { text: Array.from(value, char => map[char]).join(''), end };
  }
  const rendered = depth < 12 ? math(value, depth + 1).trim() : value;
  return { text: marker + '(' + rendered + ')', end };
}

function math(text, depth = 0) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    if (ch === '\\') {
      const name = /^[a-zA-Z]+/.exec(text.slice(i + 1))?.[0];
      if (name) {
        const result = command(text, i, name, depth);
        out += result ? result.text : '\\' + name;
        i = result ? result.end : i + name.length + 1;
        continue;
      }
      const escaped = text[i + 1];
      if (escaped && '{}%,; !\\'.includes(escaped)) {
        out += escaped === '\\' ? '\n' : escaped === '!' ? '' : ',; '.includes(escaped) ? ' ' : escaped;
        i += 2;
        continue;
      }
    }
    if (ch === '^' || ch === '_') {
      const result = script(text, i + 1, ch, depth);
      if (result) { out += result.text; i = result.end; continue; }
    }
    out += ch === '*' ? '×' : ch;
    i += 1;
  }
  return out;
}

function prose(text) {
  // The outer delimiters mark math; bare notation is limited to familiar commands and powers.
  const marker = /https?:\/\/[^\s<>]+|\]\([^\r\n)]*\)|\\(?:\[|\(|[a-zA-Z]+|[^\r\n])|\$\$?|[a-zA-Z0-9)]\^/g;
  let out = '';
  let previous = 0;
  for (let match; (match = marker.exec(text));) {
    const token = match[0];
    let result;
    if (token === '\\[' || token === '\\(' || token === '$$' || token === '$') {
      const close = token === '\\[' ? '\\]' : token === '\\(' ? '\\)' : token;
      const position = text.indexOf(close, marker.lastIndex);
      if (position >= 0) {
        const body = text.slice(marker.lastIndex, position);
        const dollars = token === '$';
        // Do not reinterpret prices like "$20, or $25" as math.
        if (!dollars || (
          /^[^\s$](?:[^\r\n]*[^\s$])?$/.test(body) &&
          !/[\d$]/.test(text[position + 1] || '') &&
          /[a-zA-Z]$|\\[a-zA-Z]+|[=_^]|[a-zA-Z\d]\s*[-+*/]\s*[a-zA-Z\d]/.test(body)
        )) {
          const end = position + close.length;
          const layout = /\\begin\s*\{(?:array|[a-zA-Z]*matrix|cases)\}/.test(body);
          result = { text: layout ? text.slice(match.index, end) : math(body.trim()), end };
        }
      }
    } else if (/^\\[a-zA-Z]/.test(token)) {
      const name = token.slice(1);
      if (style.has(name) || fractions.has(name) || name === 'sqrt' || own(symbols, name)) {
        result = command(text, match.index, name, 0);
      }
    } else if (/^[a-zA-Z0-9)]\^$/.test(token)) {
      const exponent = script(text, marker.lastIndex, '^', 0);
      if (exponent) result = { text: token[0] + exponent.text, end: exponent.end };
    }
    if (result) {
      out += text.slice(previous, match.index) + result.text;
      previous = marker.lastIndex = result.end;
    }
  }
  return out + text.slice(previous);
}

function inlineCode(text) {
  const ticks = Array.from(text.matchAll(/`+/g));
  let out = '';
  let start = 0;
  for (let i = 0; i < ticks.length; i += 1) {
    const opening = ticks[i];
    let next = i + 1;
    while (next < ticks.length && ticks[next][0].length !== opening[0].length) next += 1;
    if (next === ticks.length) continue;
    const closing = ticks[next];
    const end = closing.index + closing[0].length;
    out += prose(text.slice(start, opening.index)) + text.slice(opening.index, end);
    start = end;
    i = next;
  }
  return out + prose(text.slice(start));
}

export function formatTutorMath(text) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.match(/[^\r\n]*(?:\r\n|[\r\n]|$)/g);
  let out = '';
  let normal = '';
  let fence = '';
  for (const line of lines) {
    const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence || delimiter || /^(?: {4}|\t)/.test(line)) {
      out += inlineCode(normal) + line;
      normal = '';
      if (!fence && delimiter) fence = delimiter;
      else if (delimiter && delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = '';
    } else {
      normal += line;
    }
  }
  return out + inlineCode(normal);
}

