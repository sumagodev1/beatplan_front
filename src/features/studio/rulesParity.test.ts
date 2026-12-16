/**
 * Web ↔ server parity for the studio rules (PHASE6_CONTRACT §11.5 workflow publish checks, §11.9.3 auto-numbering).
 * The web mirrors in rules.ts must answer exactly like beatplan_back src/workflows/workflow-spec.ts and
 * src/entities/auto-number.ts. EXPECTED below was produced by running the same inputs through the backend functions
 * (backend phase-06-forms 7f3eda2); regenerate it when the server rules change.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { autoNumberIssues, autoNumberPeriod, formatAutoNumber, initialStateOf, workflowDiff, workflowIssues } from './rules';

const L = (en: string) => ({ en });
const st = (code: string, category = 'OPEN', extra: Record<string, unknown> = {}) => ({ code, category, labels: L(code), ...extra });
const tr = (from: string, action: string, to: string, extra: Record<string, unknown> = {}) => ({ from, action, to, labels: L(action), ...extra });
const workflows = {
  valid: { states: [st('NEW', 'OPEN', { initial: true }), st('WIP', 'IN_PROGRESS'), st('DONE', 'DONE', { terminal: true })], transitions: [tr('NEW', 'start', 'WIP'), tr('WIP', 'finish', 'DONE')] },
  firstIsInitial: { states: [st('A'), st('B', 'DONE', { terminal: true })], transitions: [tr('A', 'go', 'B')] },
  duplicateState: { states: [st('A', 'OPEN', { initial: true }), st('A')], transitions: [] },
  multipleInitial: { states: [st('A', 'OPEN', { initial: true }), st('B', 'OPEN', { initial: true })], transitions: [tr('A', 'go', 'B')] },
  unknownStates: { states: [st('A', 'OPEN', { initial: true }), st('B')], transitions: [tr('A', 'go', 'X'), tr('Y', 'back', 'A'), tr('A', 'rej', 'B', { rejectTo: 'Z' })] },
  terminalOutgoing: { states: [st('A', 'OPEN', { initial: true }), st('B', 'DONE', { terminal: true })], transitions: [tr('A', 'go', 'B'), tr('B', 'reopen', 'A')] },
  duplicateTransition: { states: [st('A', 'OPEN', { initial: true }), st('B'), st('C')], transitions: [tr('A', 'go', 'B'), tr('A', 'go', 'C')] },
  badGuard: { states: [st('A', 'OPEN', { initial: true }), st('B')], transitions: [tr('A', 'go', 'B', { guard: { eval: ['1'] } })] },
  unreachable: { states: [st('A', 'OPEN', { initial: true }), st('B'), st('ORPHAN')], transitions: [tr('A', 'go', 'B')] },
  reachableViaRejectTo: { states: [st('A', 'OPEN', { initial: true }), st('B'), st('REJ', 'CANCELLED', { terminal: true })], transitions: [tr('A', 'go', 'B', { rejectTo: 'REJ' })] },
  sameActionManyFroms: { states: [st('A', 'OPEN', { initial: true }), st('B'), st('X', 'CANCELLED', { terminal: true })], transitions: [tr('A', 'go', 'B'), tr('A', 'cancel', 'X'), tr('B', 'cancel', 'X')] },
};
const diffs = [
  ['valid', 'firstIsInitial'], [null, 'valid'], ['sameActionManyFroms', 'reachableViaRejectTo'],
];
const S = { schemaVersion: 1, fields: [
  { key: 'num', type: 'text' }, { key: 'amount', type: 'number' }, { key: 'req', type: 'text', required: true },
  { key: 'rx', type: 'text', regex: '[A-Z]+' }, { key: 'vis', type: 'text', visibleIf: { '==': [1, 1] } }, { key: 'dflt', type: 'text', default: 'x' },
  { key: 'rows', type: 'repeat', fields: [{ key: 'inner', type: 'text' }] }, { key: 'reqFalse', type: 'text', required: false },
] };
const schema = S;
const autoNumbers = {
  ok: { field: 'num', pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix: 'AST', reset: 'YEARLY' },
  okPlain: { field: 'num', pattern: '{SEQ}', reset: 'NEVER' },
  okMonthly: { field: 'num', pattern: 'WO/{YY}{MM}/{SEQ:3}', reset: 'MONTHLY' },
  tooLong: { field: 'num', pattern: '{SEQ}' + 'x'.repeat(60), reset: 'NEVER' },
  badChar: { field: 'num', pattern: 'A*{SEQ}', reset: 'NEVER' },
  unknownToken: { field: 'num', pattern: '{FOO}-{SEQ}', reset: 'NEVER' },
  widthOnDate: { field: 'num', pattern: '{YYYY:2}-{SEQ}', reset: 'NEVER' },
  seqWidth0: { field: 'num', pattern: '{SEQ:0}', reset: 'NEVER' },
  seqWidth13: { field: 'num', pattern: '{SEQ:13}', reset: 'NEVER' },
  noSeq: { field: 'num', pattern: '{YYYY}-X', reset: 'NEVER' },
  twoSeq: { field: 'num', pattern: '{SEQ}-{SEQ:2}', reset: 'NEVER' },
  prefixMissing: { field: 'num', pattern: '{PREFIX}{SEQ}', reset: 'NEVER' },
  yearlyNoYear: { field: 'num', pattern: '{SEQ}', reset: 'YEARLY' },
  yearlyWithYY: { field: 'num', pattern: '{YY}{SEQ}', reset: 'YEARLY' },
  monthlyNoMonth: { field: 'num', pattern: '{YYYY}{SEQ}', reset: 'MONTHLY' },
  monthlyNoYear: { field: 'num', pattern: '{MM}{SEQ}', reset: 'MONTHLY' },
  unknownField: { field: 'nope', pattern: '{SEQ}', reset: 'NEVER' },
  repeatChild: { field: 'inner', pattern: '{SEQ}', reset: 'NEVER' },
  notText: { field: 'amount', pattern: '{SEQ}', reset: 'NEVER' },
  required: { field: 'req', pattern: '{SEQ}', reset: 'NEVER' },
  regex: { field: 'rx', pattern: '{SEQ}', reset: 'NEVER' },
  visibleIf: { field: 'vis', pattern: '{SEQ}', reset: 'NEVER' },
  default: { field: 'dflt', pattern: '{SEQ}', reset: 'NEVER' },
  requiredFalse: { field: 'reqFalse', pattern: '{SEQ}', reset: 'NEVER' },
};
const formats = [
  [{ pattern: '{PREFIX}-{YYYY}-{SEQ:5}', prefix: 'AST' }, '2026-12-16', 42],
  [{ pattern: '{SEQ:3}', prefix: undefined }, '2026-01-02', 123456],
  [{ pattern: 'WO/{YY}{MM}{DD}/{SEQ}', prefix: undefined }, '2027-03-09', 7],
];

const EXPECTED = {
  "workflows": {
    "valid": [],
    "firstIsInitial": [],
    "duplicateState": [
      {
        "path": "states.1.code",
        "code": "DUPLICATE_KEY",
        "params": {
          "key": "A"
        }
      }
    ],
    "multipleInitial": [
      {
        "path": "states",
        "code": "MULTIPLE_INITIAL"
      }
    ],
    "unknownStates": [
      {
        "path": "transitions.0.to",
        "code": "UNKNOWN_STATE",
        "params": {
          "state": "X"
        }
      },
      {
        "path": "transitions.1.from",
        "code": "UNKNOWN_STATE",
        "params": {
          "state": "Y"
        }
      },
      {
        "path": "transitions.2.rejectTo",
        "code": "UNKNOWN_STATE",
        "params": {
          "state": "Z"
        }
      }
    ],
    "terminalOutgoing": [
      {
        "path": "transitions.1.from",
        "code": "TERMINAL_HAS_TRANSITIONS",
        "params": {
          "state": "B"
        }
      }
    ],
    "duplicateTransition": [
      {
        "path": "transitions.1.action",
        "code": "DUPLICATE_TRANSITION",
        "params": {
          "from": "A",
          "action": "go"
        }
      }
    ],
    "badGuard": [
      {
        "path": "transitions.0.guard.eval",
        "code": "UNSUPPORTED_OPERATOR",
        "params": {
          "operator": "eval"
        }
      }
    ],
    "unreachable": [
      {
        "path": "states.2.code",
        "code": "UNREACHABLE_STATE",
        "params": {
          "state": "ORPHAN"
        }
      }
    ],
    "reachableViaRejectTo": [],
    "sameActionManyFroms": []
  },
  "initial": {
    "valid": "NEW",
    "firstIsInitial": "A",
    "duplicateState": "A",
    "multipleInitial": "A",
    "unknownStates": "A",
    "terminalOutgoing": "A",
    "duplicateTransition": "A",
    "badGuard": "A",
    "unreachable": "A",
    "reachableViaRejectTo": "A",
    "sameActionManyFroms": "A"
  },
  "diffs": [
    {
      "statesAdded": [
        "A",
        "B"
      ],
      "statesRemoved": [
        "NEW",
        "WIP",
        "DONE"
      ],
      "transitionsAdded": [
        "A/go→B"
      ],
      "transitionsRemoved": [
        "NEW/start→WIP",
        "WIP/finish→DONE"
      ]
    },
    {
      "statesAdded": [
        "NEW",
        "WIP",
        "DONE"
      ],
      "statesRemoved": [],
      "transitionsAdded": [
        "NEW/start→WIP",
        "WIP/finish→DONE"
      ],
      "transitionsRemoved": []
    },
    {
      "statesAdded": [
        "REJ"
      ],
      "statesRemoved": [
        "X"
      ],
      "transitionsAdded": [],
      "transitionsRemoved": [
        "A/cancel→X",
        "B/cancel→X"
      ]
    }
  ],
  "autoNumbers": {
    "ok": [],
    "okPlain": [],
    "okMonthly": [],
    "tooLong": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "TOO_LONG",
          "max": 60
        }
      }
    ],
    "badChar": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "INVALID_CHARACTER"
        }
      }
    ],
    "unknownToken": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "UNKNOWN_TOKEN",
          "token": "FOO"
        }
      }
    ],
    "widthOnDate": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "UNKNOWN_TOKEN",
          "token": "YYYY:2"
        }
      }
    ],
    "seqWidth0": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "SEQ_WIDTH",
          "min": 1,
          "max": 12
        }
      }
    ],
    "seqWidth13": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "SEQ_WIDTH",
          "min": 1,
          "max": 12
        }
      }
    ],
    "noSeq": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "NO_SEQUENCE"
        }
      }
    ],
    "twoSeq": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "MULTIPLE_SEQUENCES"
        }
      }
    ],
    "prefixMissing": [
      {
        "path": "autoNumber.pattern",
        "code": "INVALID_AUTO_NUMBER_PATTERN",
        "params": {
          "reason": "PREFIX_MISSING"
        }
      }
    ],
    "yearlyNoYear": [
      {
        "path": "autoNumber.reset",
        "code": "RESET_NEEDS_PERIOD",
        "params": {
          "needs": [
            "YYYY"
          ]
        }
      }
    ],
    "yearlyWithYY": [],
    "monthlyNoMonth": [
      {
        "path": "autoNumber.reset",
        "code": "RESET_NEEDS_PERIOD",
        "params": {
          "needs": [
            "YYYY",
            "MM"
          ]
        }
      }
    ],
    "monthlyNoYear": [
      {
        "path": "autoNumber.reset",
        "code": "RESET_NEEDS_PERIOD",
        "params": {
          "needs": [
            "YYYY",
            "MM"
          ]
        }
      }
    ],
    "unknownField": [
      {
        "path": "autoNumber.field",
        "code": "UNKNOWN_FIELD",
        "params": {
          "key": "nope"
        }
      }
    ],
    "repeatChild": [
      {
        "path": "autoNumber.field",
        "code": "UNKNOWN_FIELD",
        "params": {
          "key": "inner"
        }
      }
    ],
    "notText": [
      {
        "path": "autoNumber.field",
        "code": "NOT_AUTO_NUMBERABLE",
        "params": {
          "reason": "TYPE",
          "type": "number"
        }
      }
    ],
    "required": [
      {
        "path": "autoNumber.field",
        "code": "NOT_AUTO_NUMBERABLE",
        "params": {
          "reason": "required"
        }
      }
    ],
    "regex": [
      {
        "path": "autoNumber.field",
        "code": "NOT_AUTO_NUMBERABLE",
        "params": {
          "reason": "regex"
        }
      }
    ],
    "visibleIf": [
      {
        "path": "autoNumber.field",
        "code": "NOT_AUTO_NUMBERABLE",
        "params": {
          "reason": "visibleIf"
        }
      }
    ],
    "default": [
      {
        "path": "autoNumber.field",
        "code": "NOT_AUTO_NUMBERABLE",
        "params": {
          "reason": "default"
        }
      }
    ],
    "requiredFalse": []
  },
  "formats": [
    "AST-2026-00042",
    "123456",
    "WO/270309/7"
  ],
  "periods": [
    "ALL",
    "Y2026",
    "M2026-12"
  ]
} as const;

describe('studio rules = server rules (parity)', () => {
  it.each(Object.keys(workflows))('workflowIssues: %s', (k) => {
    expect(workflowIssues((workflows as any)[k])).toEqual((EXPECTED.workflows as any)[k]);
  });
  it.each(Object.keys(workflows))('initialStateOf: %s', (k) => {
    expect(initialStateOf((workflows as any)[k])).toBe((EXPECTED.initial as any)[k]);
  });
  it('workflowDiff', () => {
    expect((diffs as any[]).map(([a, b]) => workflowDiff(a ? (workflows as any)[a] : null, (workflows as any)[b]))).toEqual(EXPECTED.diffs);
  });
  it.each(Object.keys(autoNumbers))('autoNumberIssues: %s', (k) => {
    expect(autoNumberIssues(schema as any, (autoNumbers as any)[k])).toEqual((EXPECTED.autoNumbers as any)[k]);
  });
  it('formatAutoNumber and autoNumberPeriod', () => {
    expect((formats as any[]).map(([a, d, s]) => formatAutoNumber(a, d, s))).toEqual(EXPECTED.formats);
    expect((['NEVER', 'YEARLY', 'MONTHLY'] as const).map((r) => autoNumberPeriod(r, '2026-12-16'))).toEqual(EXPECTED.periods);
  });
});
