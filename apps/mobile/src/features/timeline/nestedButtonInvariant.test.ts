import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const MOBILE_SRC_DIR = fileURLToPath(new URL("../..", import.meta.url));

const TARGET_FILES = [
  "features/timeline/MacroSummaryCard.tsx",
  "features/timeline/TimelineScreen.tsx",
  "features/timeline/EntryEditSheet.tsx",
  "features/timeline/SwipeToDeleteRow.tsx",
  "features/timeline/DayScrollbar.tsx",
  "features/timeline/FrequentMealsCard.tsx",
  "features/timeline/RepeatDayCard.tsx",
  "features/timeline/CopyPreviousDayMealSheet.tsx",
  "features/timeline/FriendLogView.tsx",
  "features/shared/FoodPhotoLightbox.tsx",
  "features/shared/NutriScoreBadge.tsx",
  "features/shared/GlycemicPill.tsx",
  "features/shared/MealHealthPill.tsx",
  "app/(tabs)/_layout.tsx",
] as const;

const ALWAYS_INTERACTIVE_TAGS = new Set([
  "Tappable",
  "Pressable",
  "Button",
  "IconButton",
  "TouchableOpacity",
  "TouchableHighlight",
]);

const ON_PRESS_INTERACTIVE_TAGS = new Set(["NutriScoreBadge", "GlycemicPill", "MealHealthPill", "MacroSummaryCard"]);

interface InteractiveLocation {
  tag: string;
  line: number;
}

interface NestedButtonViolation {
  filePath: string;
  outerTag: string;
  outerLine: number;
  innerTag: string;
  innerLine: number;
  viaVariable?: string;
}

function getLineNumber(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

function getTagName(sourceFile: ts.SourceFile, tagName: ts.JsxTagNameExpression): string {
  return ts.isIdentifier(tagName) ? tagName.text : tagName.getText(sourceFile);
}

function hasOnPressAttribute(sourceFile: ts.SourceFile, attributes: ts.JsxAttributes): boolean {
  for (const prop of attributes.properties) {
    if (!ts.isJsxAttribute(prop)) continue;
    const name = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(sourceFile);
    if (name !== "onPress") continue;
    if (
      prop.initializer &&
      ts.isJsxExpression(prop.initializer) &&
      prop.initializer.expression &&
      ts.isIdentifier(prop.initializer.expression) &&
      prop.initializer.expression.text === "undefined"
    ) {
      continue;
    }
    return true;
  }
  return false;
}

function isInteractiveOpening(
  sourceFile: ts.SourceFile,
  node: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
): string | null {
  const tag = getTagName(sourceFile, node.tagName);
  if (ALWAYS_INTERACTIVE_TAGS.has(tag)) return tag;
  if (ON_PRESS_INTERACTIVE_TAGS.has(tag) && hasOnPressAttribute(sourceFile, node.attributes)) {
    return tag;
  }
  return null;
}

/**
 * Finds the first interactive JSX element inside a variable's initializer expression,
 * including references to other already-recorded interactive JSX variables.
 */
function findInteractiveInInitializer(
  sourceFile: ts.SourceFile,
  expr: ts.Expression,
  knownVars: ReadonlyMap<string, InteractiveLocation>,
): InteractiveLocation | null {
  const unwrapped = ts.isParenthesizedExpression(expr) ? expr.expression : expr;
  if (ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped)) {
    return null;
  }

  let found: InteractiveLocation | null = null;

  function visit(node: ts.Node): void {
    if (found) return;

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = isInteractiveOpening(sourceFile, node);
      if (tag) {
        found = { tag, line: getLineNumber(sourceFile, node) };
        return;
      }
    }

    if (ts.isJsxAttribute(node)) {
      return;
    }

    if (ts.isJsxExpression(node) && node.expression) {
      const viaVar = findReferencedInteractiveVar(node.expression, knownVars);
      if (viaVar) {
        found = viaVar.location;
        return;
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(unwrapped);
  return found;
}

function findReferencedInteractiveVar(
  expr: ts.Expression,
  knownVars: ReadonlyMap<string, InteractiveLocation>,
): { name: string; location: InteractiveLocation } | null {
  if (ts.isParenthesizedExpression(expr)) {
    return findReferencedInteractiveVar(expr.expression, knownVars);
  }
  if (ts.isIdentifier(expr)) {
    const location = knownVars.get(expr.text);
    return location ? { name: expr.text, location } : null;
  }
  if (ts.isConditionalExpression(expr)) {
    return (
      findReferencedInteractiveVar(expr.whenTrue, knownVars) ?? findReferencedInteractiveVar(expr.whenFalse, knownVars)
    );
  }
  if (
    ts.isBinaryExpression(expr) &&
    (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
      expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    return findReferencedInteractiveVar(expr.left, knownVars) ?? findReferencedInteractiveVar(expr.right, knownVars);
  }
  return null;
}

function collectScopeInteractiveVars(
  sourceFile: ts.SourceFile,
  statements: ts.NodeArray<ts.Statement>,
  parentVars: ReadonlyMap<string, InteractiveLocation>,
): Map<string, InteractiveLocation> {
  const scopeVars = new Map(parentVars);
  for (const stmt of statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) continue;
      if (!decl.initializer) {
        scopeVars.delete(decl.name.text);
        continue;
      }
      const interactive = findInteractiveInInitializer(sourceFile, decl.initializer, scopeVars);
      if (interactive) {
        scopeVars.set(decl.name.text, interactive);
      } else {
        scopeVars.delete(decl.name.text);
      }
    }
  }
  return scopeVars;
}

function findNestedButtonViolations(sourceText: string, filePath: string): NestedButtonViolation[] {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const violations: NestedButtonViolation[] = [];

  function walk(
    node: ts.Node,
    outerInteractive: InteractiveLocation | null,
    jsxVars: ReadonlyMap<string, InteractiveLocation>,
  ): void {
    if (ts.isSourceFile(node) || ts.isBlock(node)) {
      const nextVars = collectScopeInteractiveVars(sourceFile, node.statements, jsxVars);
      for (const stmt of node.statements) {
        walk(stmt, outerInteractive, nextVars);
      }
      return;
    }

    if (ts.isJsxElement(node)) {
      const tag = isInteractiveOpening(sourceFile, node.openingElement);
      const line = getLineNumber(sourceFile, node.openingElement);
      if (tag && outerInteractive) {
        violations.push({
          filePath,
          outerTag: outerInteractive.tag,
          outerLine: outerInteractive.line,
          innerTag: tag,
          innerLine: line,
        });
      }

      // Attributes on a JSX element are not rendered children; inspect them with no outer button
      // so callback props like onPress={() => ...} do not falsely inherit the button context.
      walk(node.openingElement.attributes, null, jsxVars);

      const childOuter = tag ? { tag, line } : outerInteractive;
      for (const child of node.children) {
        walk(child, childOuter, jsxVars);
      }
      return;
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tag = isInteractiveOpening(sourceFile, node);
      if (tag && outerInteractive) {
        violations.push({
          filePath,
          outerTag: outerInteractive.tag,
          outerLine: outerInteractive.line,
          innerTag: tag,
          innerLine: getLineNumber(sourceFile, node),
        });
      }
      walk(node.attributes, null, jsxVars);
      return;
    }

    if (ts.isJsxExpression(node) && outerInteractive && node.expression) {
      const ref = findReferencedInteractiveVar(node.expression, jsxVars);
      if (ref) {
        violations.push({
          filePath,
          outerTag: outerInteractive.tag,
          outerLine: outerInteractive.line,
          innerTag: ref.location.tag,
          innerLine: ref.location.line,
          viaVariable: ref.name,
        });
      }
    }

    ts.forEachChild(node, (child) => walk(child, outerInteractive, jsxVars));
  }

  walk(sourceFile, null, new Map());
  return violations;
}

function formatViolation(v: NestedButtonViolation): string {
  const via = v.viaVariable ? ` (via {${v.viaVariable}})` : "";
  return `${v.filePath}: <${v.innerTag}> at line ${v.innerLine}${via} is nested inside <${v.outerTag}> at line ${v.outerLine}`;
}

describe("nested button invariant", () => {
  describe("detector self-tests", () => {
    it("catches direct interactive badge nested inside Tappable", () => {
      const code = `
        export function Bad() {
          return (
            <Tappable onPress={() => {}}>
              <NutriScoreBadge grade="A" onPress={() => {}} />
            </Tappable>
          );
        }
      `;
      const violations = findNestedButtonViolations(code, "direct.tsx");
      assert.equal(violations.length, 1);
      assert.equal(violations[0]?.outerTag, "Tappable");
      assert.equal(violations[0]?.innerTag, "NutriScoreBadge");
    });

    it("catches variable-bound JSX indirection inside Tappable", () => {
      const code = `
        export function BadIndirect() {
          const body = (
            <View>
              <NutriScoreBadge grade="B" onPress={() => {}} />
            </View>
          );
          return <Tappable onPress={() => {}}>{body}</Tappable>;
        }
      `;
      const violations = findNestedButtonViolations(code, "indirect.tsx");
      assert.equal(violations.length, 1);
      assert.equal(violations[0]?.outerTag, "Tappable");
      assert.equal(violations[0]?.innerTag, "NutriScoreBadge");
      assert.equal(violations[0]?.viaVariable, "body");
    });

    it("allows sibling interactive elements inside a non-interactive Card", () => {
      const code = `
        export function GoodSiblings() {
          return (
            <Card>
              <NutriScoreBadge grade="A" onPress={() => {}} />
              <Tappable onPress={() => {}}>
                <Text>ok</Text>
              </Tappable>
            </Card>
          );
        }
      `;
      const violations = findNestedButtonViolations(code, "siblings.tsx");
      assert.deepEqual(violations, []);
    });

    it("allows non-interactive NutriScoreBadge (no onPress) inside Tappable", () => {
      const code = `
        export function GoodStaticBadge() {
          return (
            <Tappable onPress={() => {}}>
              <NutriScoreBadge grade="A" />
            </Tappable>
          );
        }
      `;
      const violations = findNestedButtonViolations(code, "static-badge.tsx");
      assert.deepEqual(violations, []);
    });
  });

  describe("timeline and shared components", () => {
    for (const relPath of TARGET_FILES) {
      it(`has no nested interactive buttons in ${relPath}`, () => {
        const fullPath = path.join(MOBILE_SRC_DIR, relPath);
        assert.equal(fs.existsSync(fullPath), true, `Expected file to exist: ${relPath}`);
        const sourceText = fs.readFileSync(fullPath, "utf8");
        const violations = findNestedButtonViolations(sourceText, relPath);
        assert.deepEqual(
          violations.map(formatViolation),
          [],
          `Nested interactive button(s) found:\n${violations.map(formatViolation).join("\n")}`,
        );
      });
    }
  });
});
