"use client";

import React, { useState, useMemo } from "react";

const C = {
  ink: "#1E2A32",
  teal: "#028090",
  seaf: "#00A896",
  mint: "#02C39A",
  amber: "#E9A23B",
  coral: "#E4572E",
  card: "#F1F6F6",
  mute: "#5A6B72",
  line: "#D8E3E3",
  bg: "#FBFDFD",
  white: "#FFFFFF",
};
const SERIF = "Georgia, 'Times New Roman', serif";
const MONO = "'SF Mono', 'Fira Mono', Consolas, monospace";

// LEXER: turns the rule text into a list of tokens
function tokenize(input) {
  const tokens = [];
  const KEYWORDS = { AND: "AND", OR: "OR", NOT: "NOT", TRUE: "BOOL", FALSE: "BOOL" };
  const SYMBOLS = {
    ">=": "GTE", "<=": "LTE", "!=": "NEQ",
    ">": "GT", "<": "LT", "=": "EQ",
    "(": "LPAREN", ")": "RPAREN",
  };
  // Each pattern uses the "y" flag so it only matches at the current position
  const patterns = [
    { kind: "space", regex: /\s+/y },
    { kind: "number", regex: /-?\d+(\.\d+)?/y },
    { kind: "string", regex: /"[^"]*"|'[^']*'/y },
    { kind: "word", regex: /[A-Za-z_]\w*/y },
    { kind: "symbol", regex: />=|<=|!=|>|<|=|\(|\)/y },
  ];

  let pos = 0;
  while (pos < input.length) {
    let kind = null;
    let text = "";

    for (const p of patterns) {
      p.regex.lastIndex = pos;
      const match = p.regex.exec(input);
      if (match) {
        kind = p.kind;
        text = match[0];
        break;
      }
    }

    if (!kind) {
      const ch = input[pos];
      const message =
        ch === '"' || ch === "'"
          ? `Unterminated text starting at position ${pos + 1}.`
          : `Unexpected character '${ch}' at position ${pos + 1}.`;
      return { tokens, error: { message } };
    }

    if (kind === "number") {
      tokens.push({ type: "NUMBER", text, value: Number(text), pos });
    } else if (kind === "string") {
      tokens.push({ type: "STRING", text, value: text.slice(1, -1), pos });
    } else if (kind === "word") {
      const upper = text.toUpperCase();
      const type = Object.hasOwn(KEYWORDS, upper) ? KEYWORDS[upper] : "FIELD";
      const value = type === "BOOL" ? upper === "TRUE" : text;
      tokens.push({ type, text, value, pos });
    } else if (kind === "symbol") {
      tokens.push({ type: SYMBOLS[text], text, value: text, pos });
    }

    pos += text.length;
  }

  return { tokens };
}

// PARSER: recursive descent. Precedence from lowest to highest: OR, AND, NOT, comparison
//   or         -> and ("OR" and)*
//   and        -> not ("AND" not)*
//   not        -> "NOT" not | comparison
//   comparison -> primary (operator primary)?
//   primary    -> NUMBER | STRING | BOOL | FIELD | "(" or ")"
function parse(tokens) {
  if (tokens.length === 0) return { ast: null };

  const OPERATORS = ["GT", "GTE", "LT", "LTE", "EQ", "NEQ"];
  let current = 0;

  const peek = () => tokens[current];
  const advance = () => tokens[current++];
  const check = (type) => peek()?.type === type;
  const fail = (message) => {
    throw new Error(message);
  };

  function parseOr() {
    let node = parseAnd();
    while (check("OR")) {
      advance();
      node = { type: "Or", left: node, right: parseAnd() };
    }
    return node;
  }

  function parseAnd() {
    let node = parseNot();
    while (check("AND")) {
      advance();
      node = { type: "And", left: node, right: parseNot() };
    }
    return node;
  }

  function parseNot() {
    if (check("NOT")) {
      advance();
      return { type: "Not", operand: parseNot() };
    }
    return parseComparison();
  }

  function parseComparison() {
    const left = parsePrimary();
    if (OPERATORS.includes(peek()?.type)) {
      const op = advance().text;
      return { type: "Compare", op, left, right: parsePrimary() };
    }
    return left;
  }

  function parsePrimary() {
    const token = advance();
    if (!token) fail("The rule ends too early. A field or value is missing.");

    switch (token.type) {
      case "NUMBER": return { type: "Number", value: token.value };
      case "STRING": return { type: "String", value: token.value };
      case "BOOL": return { type: "Bool", value: token.value };
      case "FIELD": return { type: "Field", name: token.value };
      case "LPAREN": {
        const node = parseOr();
        if (!check("RPAREN")) fail(`Missing ')' for the '(' at position ${token.pos + 1}.`);
        advance();
        return node;
      }
      default:
        return fail(`Expected a field or value but found '${token.text}' at position ${token.pos + 1}.`);
    }
  }

  try {
    const ast = parseOr();
    if (current < tokens.length) {
      const extra = peek();
      fail(`Unexpected '${extra.text}' at position ${extra.pos + 1}.`);
    }
    return { ast };
  } catch (err) {
    return { ast: null, error: { message: err.message } };
  }
}

function evaluate(node, ctx, notes) {
  switch (node.type) {
    case "Or": return evaluate(node.left, ctx, notes) || evaluate(node.right, ctx, notes);
    case "And": return evaluate(node.left, ctx, notes) && evaluate(node.right, ctx, notes);
    case "Not": return !evaluate(node.operand, ctx, notes);
    case "Compare": {
      const l = valueOf(node.left, ctx, notes);
      const r = valueOf(node.right, ctx, notes);
      switch (node.op) {
        case ">": return l > r;
        case ">=": return l >= r;
        case "<": return l < r;
        case "<=": return l <= r;
        case "=": return l === r;
        case "!=": return l !== r;
        default: return false;
      }
    }
    default: return truthy(valueOf(node, ctx, notes));
  }
}

function valueOf(node, ctx, notes) {
  if (node.type === "Number") return node.value;
  if (node.type === "String") return node.value;
  if (node.type === "Bool") return node.value;
  if (node.type === "Field") {
    if (!ctx || !(node.name in ctx)) {
      notes.push(`Field '${node.name}' is not in your sample data — treated as missing.`);
      return undefined;
    }
    return ctx[node.name];
  }
  return truthy(evaluate(node, ctx, notes));
}

function truthy(v) {
  return v !== undefined && v !== null && v !== false && v !== 0 && v !== "";
}

const TOKEN_STYLE = {
  NUMBER: C.mint,
  STRING: C.seaf,
  FIELD: C.teal,
  AND: C.coral,
  OR: C.coral,
  NOT: C.coral,
  BOOL: C.amber,
  GT: C.amber,
  GTE: C.amber,
  LT: C.amber,
  LTE: C.amber,
  EQ: C.amber,
  NEQ: C.amber,
  LPAREN: C.mute,
  RPAREN: C.mute,
};

const TOKEN_LABEL = {
  NUMBER: "number",
  STRING: "text",
  FIELD: "field",
  AND: "AND",
  OR: "OR",
  NOT: "NOT",
  BOOL: "true/false",
  GT: "operator",
  GTE: "operator",
  LT: "operator",
  LTE: "operator",
  EQ: "operator",
  NEQ: "operator",
  LPAREN: "(",
  RPAREN: ")",
};

function nodeSummary(n) {
  switch (n.type) {
    case "And": return ["AND", "both sides must be true", C.coral];
    case "Or": return ["OR", "at least one side must be true", C.coral];
    case "Not": return ["NOT", "flips true and false", C.coral];
    case "Compare": return [`Compare  ${n.op}`, "checks one value against another", C.seaf];
    case "Field": return [`field: ${n.name}`, "looks this up in your data", C.teal];
    case "Number": return [`number: ${n.value}`, "", C.mint];
    case "String": return [`text: "${n.value}"`, "", C.seaf];
    case "Bool": return [`${n.value}`, "", C.amber];
    default: return [n.type, "", C.mute];
  }
}

function children(n) {
  if (n.type === "And" || n.type === "Or" || n.type === "Compare") return [n.left, n.right];
  if (n.type === "Not") return [n.operand];
  return [];
}

function TreeNode({ node, depth }) {
  if (!node) return null;
  const [label, hint, color] = nodeSummary(node);
  const kids = children(node);
  return (
    <div style={{ marginLeft: depth === 0 ? 0 : 18 }}>
      <div className="flex items-center gap-2 py-1">
        <span style={{ width: 10, height: 10, borderRadius: 3, background: color, flexShrink: 0 }} />
        <span style={{ fontFamily: MONO, fontSize: 14, color: C.ink, fontWeight: 600 }}>{label}</span>
        {hint ? <span style={{ fontSize: 12, color: C.mute }}>{hint}</span> : null}
      </div>
      {kids.length > 0 && (
        <div style={{ borderLeft: `2px solid ${C.line}`, marginLeft: 4 }}>
          {kids.map((k, idx) => (
            <TreeNode key={idx} node={k} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  );
}

const PRESETS = [
  { label: "Scholarship", rule: 'gwa <= 1.75 AND units >= 18 AND hasFailingGrade = false', data: '{\n  "gwa": 1.5,\n  "units": 21,\n  "hasFailingGrade": false\n}' },
  { label: "Loan", rule: 'age >= 18 AND income > 30000 AND creditScore > 650', data: '{\n  "age": 22,\n  "income": 45000,\n  "creditScore": 700\n}' },
  { label: "Exam permit", rule: 'enrolled = true AND (balance = 0 OR hasPromissoryNote = true)', data: '{\n  "enrolled": true,\n  "balance": 2500,\n  "hasPromissoryNote": true\n}' },
  { label: "Job applicant", rule: 'age >= 18 AND (degree = "BSIT" OR degree = "BSCS") AND NOT currentlyEmployed', data: '{\n  "age": 23,\n  "degree": "BSIT",\n  "currentlyEmployed": false\n}' },
  { label: "Voter (not eligible)", rule: 'age >= 18 AND registered = true', data: '{\n  "age": 17,\n  "registered": false\n}' },
];

// Turns an AST node back into readable rule text
function describe(node) {
  switch (node.type) {
    case "And": return `${describe(node.left)} AND ${describe(node.right)}`;
    case "Or": return `(${describe(node.left)} OR ${describe(node.right)})`;
    case "Not": return `NOT ${describe(node.operand)}`;
    case "Compare": return `${describe(node.left)} ${node.op} ${describe(node.right)}`;
    case "Field": return node.name;
    case "String": return `"${node.value}"`;
    default: return String(node.value);
  }
}

// Splits the rule at its top-level ANDs so each requirement can be checked on its own
function requirements(node) {
  return node.type === "And" ? [...requirements(node.left), ...requirements(node.right)] : [node];
}

function Panel({ n, title, subtitle, active, error, children }) {
  return (
    <section style={{ background: C.white, border: `1px solid ${C.line}`, borderRadius: 14, overflow: "hidden" }}>
      <header className="flex items-start gap-3 px-4 py-3" style={{ background: active ? C.card : C.white, borderBottom: `1px solid ${C.line}` }}>
        <span className="flex items-center justify-center" style={{ width: 26, height: 26, borderRadius: 8, background: error ? C.coral : C.teal, color: "#fff", fontFamily: SERIF, fontWeight: 700, fontSize: 14, flexShrink: 0 }}>
          {n}
        </span>
        <div>
          <h2 style={{ fontFamily: SERIF, fontSize: 17, color: C.ink, margin: 0, lineHeight: 1.2 }}>{title}</h2>
          <p style={{ fontSize: 12.5, color: C.mute, margin: "2px 0 0" }}>{subtitle}</p>
        </div>
      </header>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}

function ErrorNote({ message }) {
  return (
    <div className="flex gap-2 items-start px-3 py-2" style={{ background: "#FCEDE8", border: `1px solid ${C.coral}`, borderRadius: 10 }}>
      <span style={{ color: C.coral, fontWeight: 700, fontFamily: MONO }}>!</span>
      <span style={{ fontSize: 13.5, color: C.ink }}>{message}</span>
    </div>
  );
}

export default function App() {
  const [rule, setRule] = useState(PRESETS[0].rule);
  const [dataText, setDataText] = useState(PRESETS[0].data);

  const lex = useMemo(() => tokenize(rule) || { tokens: [] }, [rule]);
  const par = useMemo(() => (lex.error ? { ast: null } : parse(lex.tokens || []) || { ast: null }), [lex]);

  const dataParse = useMemo(() => {
    try {
      return { data: JSON.parse(dataText) };
    } catch {
      return { error: "Invalid JSON. Check for a missing comma, quote, or bracket." };
    }
  }, [dataText]);

  const result = useMemo(() => {
    if (lex.error || par.error || !par.ast || dataParse.error) return null;
    const notes = [];
    const value = evaluate(par.ast, dataParse.data, notes);
    const checks = requirements(par.ast).map((node) => ({
      text: describe(node),
      passed: evaluate(node, dataParse.data, []),
    }));
    return { value, notes, checks };
  }, [par, dataParse, lex]);

  const applyPreset = (p) => {
    setRule(p.rule);
    setDataText(p.data);
  };

  const tokens = Array.isArray(lex.tokens) ? lex.tokens : [];
  const hasTokens = !lex.error && tokens.length > 0;
  const hasAst = hasTokens && !par.error && !!par.ast;

  const stages = [
    { name: "Lexer", ok: hasTokens, note: hasTokens ? `${tokens.length} tokens` : "not ready" },
    { name: "Parser", ok: hasAst, note: hasAst ? "AST built" : "not ready" },
    { name: "Evaluator", ok: !!result, note: result ? "evaluated" : "waiting" },
    { name: "Result", ok: !!result, note: result ? (result.value ? "eligible" : "not eligible") : "—" },
  ];

  return (
    <div style={{ background: C.bg, minHeight: "100%", fontFamily: "system-ui, -apple-system, sans-serif", color: C.ink }}>
      <div className="mx-auto px-5 py-6" style={{ maxWidth: 1080 }}>
        <div className="mb-5">
          <p style={{ fontSize: 12.5, letterSpacing: 2, color: C.teal, fontWeight: 700, margin: 0 }}>ELIGIBILITY CHECKER</p>
          <h1 style={{ fontFamily: SERIF, fontSize: 28, color: C.ink, margin: "4px 0 6px", lineHeight: 1.15 }}>Check if an applicant qualifies</h1>
          <p style={{ fontSize: 14.5, color: C.mute, margin: 0, maxWidth: 680 }}>
            Write the requirements as a rule, enter the applicant’s details, and see which requirements are met.
          </p>
        </div>

        <div className="flex flex-wrap items-stretch gap-2 mb-6">
          {stages.map((s, i) => (
            <React.Fragment key={s.name}>
              <div className="flex-1 px-3 py-2" style={{ minWidth: 130, borderRadius: 12, background: s.ok ? C.teal : C.line, color: s.ok ? "#fff" : C.mute, transition: "background 200ms" }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>{i + 1}. {s.name}</div>
                <div style={{ fontSize: 12, opacity: 0.9, fontFamily: s.name === "Result" ? MONO : "inherit" }}>{s.note}</div>
              </div>
              {i < stages.length - 1 && <div className="flex items-center" style={{ color: C.mute, fontSize: 18 }}>&rarr;</div>}
            </React.Fragment>
          ))}
        </div>

        <div className="grid gap-5">
          <div className="grid gap-5 md:grid-cols-2">
            <Panel n="A" title="Eligibility Rule" subtitle="Enter the requirements or pick a sample" active>
              <textarea
                value={rule}
                onChange={(e) => setRule(e.target.value)}
                spellCheck={false}
                rows={3}
                style={{ width: "100%", boxSizing: "border-box", fontFamily: MONO, fontSize: 15, color: C.ink, border: `1px solid ${C.line}`, borderRadius: 10, padding: 12, resize: "vertical", outline: "none", background: C.white }}
              />
              <div className="flex flex-wrap gap-2 mt-3">
                {PRESETS.map((p) => (
                  <button
                    key={p.label}
                    onClick={() => applyPreset(p)}
                    style={{ fontSize: 12.5, color: C.teal, background: C.card, border: `1px solid ${C.line}`, borderRadius: 999, padding: "5px 12px", cursor: "pointer" }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p style={{ fontSize: 12, color: C.mute, marginTop: 10 }}>
                Supported syntax: <code style={{ fontFamily: MONO }}>AND</code>, <code style={{ fontFamily: MONO }}>OR</code>, <code style={{ fontFamily: MONO }}>NOT</code>, parentheses, and <code style={{ fontFamily: MONO }}>&gt; &gt;= &lt; &lt;= = !=</code>
              </p>
            </Panel>

            <Panel n="B" title="Applicant Data" subtitle="The applicant’s details as a JSON object" active error={!!dataParse.error}>
              <textarea
                value={dataText}
                onChange={(e) => setDataText(e.target.value)}
                spellCheck={false}
                rows={6}
                style={{ width: "100%", boxSizing: "border-box", fontFamily: MONO, fontSize: 14, color: C.ink, border: `1px solid ${dataParse.error ? C.coral : C.line}`, borderRadius: 10, padding: 12, resize: "vertical", outline: "none", background: C.white }}
              />
              {dataParse.error && <div className="mt-3"><ErrorNote message={dataParse.error} /></div>}
            </Panel>
          </div>

          <Panel n="1" title="Tokens" subtitle="Output from tokenize(input)" active={hasTokens} error={!!lex.error}>
            {lex.error ? (
              <ErrorNote message={lex.error.message} />
            ) : tokens.length === 0 ? (
              <span style={{ color: C.mute, fontSize: 13 }}>Enter a rule to see its tokens.</span>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tokens.map((t, i) => (
                  <div key={i} style={{ border: `1px solid ${TOKEN_STYLE[t.type] || C.mute}`, borderRadius: 9, overflow: "hidden", minWidth: 44, textAlign: "center" }}>
                    <div style={{ fontFamily: MONO, fontSize: 14, fontWeight: 700, color: "#fff", background: TOKEN_STYLE[t.type] || C.mute, padding: "3px 9px" }}>{t.text}</div>
                    <div style={{ fontSize: 10.5, color: C.mute, padding: "2px 6px" }}>{TOKEN_LABEL[t.type] || t.type.toLowerCase()}</div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel n="2" title="Abstract Syntax Tree (AST)" subtitle="Output from parse(tokens)" active={hasAst} error={!!par.error}>
            {lex.error ? (
              <span style={{ color: C.mute, fontSize: 13 }}>Fix lexer errors first.</span>
            ) : par.error ? (
              <ErrorNote message={par.error.message} />
            ) : par.ast ? (
              <TreeNode node={par.ast} depth={0} />
            ) : (
              <span style={{ color: C.mute, fontSize: 13 }}>Enter a complete rule to see its tree.</span>
            )}
          </Panel>

          <Panel n="3" title="Eligibility Result" subtitle="Checks the applicant against the rule" active={!!result}>
            {!result ? (
              <span style={{ color: C.mute, fontSize: 13 }}>Enter a valid rule and applicant data to check eligibility.</span>
            ) : (
              <div>
                <div className="flex items-center gap-3">
                  <span style={{ fontFamily: MONO, fontSize: 30, fontWeight: 700, color: result.value ? C.seaf : C.coral }}>
                    {result.value ? "Eligible" : "Not eligible"}
                  </span>
                  <span style={{ fontSize: 14, color: C.mute }}>
                    {result.value ? "The applicant meets the rule." : "The applicant does not meet the rule."}
                  </span>
                </div>
                <ul className="mt-3 flex flex-col gap-1">
                  {result.checks.map((c, i) => (
                    <li key={i} className="flex gap-2" style={{ fontFamily: MONO, fontSize: 13.5 }}>
                      <span style={{ color: c.passed ? C.seaf : C.coral, fontWeight: 700 }}>{c.passed ? "✓" : "✗"}</span>
                      <span>{c.text}</span>
                    </li>
                  ))}
                </ul>
                {result.notes.length > 0 && (
                  <div className="mt-3 flex flex-col gap-2">
                    {result.notes.map((nt, i) => (
                      <div key={i} style={{ fontSize: 12.5, color: C.ink, background: "#FDF6E9", border: `1px solid ${C.amber}`, borderRadius: 8, padding: "6px 10px" }}>
                        {nt}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
