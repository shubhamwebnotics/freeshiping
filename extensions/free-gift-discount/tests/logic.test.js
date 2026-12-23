import fs from "node:fs";
import path from "node:path";
import { describe, beforeAll, test, expect } from "vitest";
import { loadSchema, loadInputQuery, loadFixture, validateTestAssets } from "@shopify/shopify-function-test-helpers";
import { cartLinesDiscountsGenerateRun } from "../src/cart_lines_discounts_generate_run.js";

const directory = path.join(import.meta.dirname, "fixtures");
const root = path.dirname(import.meta.dirname);
let schema, inputQueryAST;
beforeAll(async () => {
  schema = await loadSchema(path.join(root, "schema.graphql"));
  inputQueryAST = await loadInputQuery(path.join(root, "src", "cart_lines_discounts_generate_run.graphql"));
});
describe("Gift business rules and Shopify schema", () => {
  for (const filename of fs.readdirSync(directory).filter(name => name.endsWith(".json"))) {
    test(filename, async () => {
      const fixture = await loadFixture(path.join(directory, filename));
      const result = await validateTestAssets({ schema, fixture, inputQueryAST });
      expect(result.error).toBeUndefined();
      expect(result.inputQuery.errors).toEqual([]);
      expect(result.inputFixture.errors).toEqual([]);
      expect(result.outputFixture.errors).toEqual([]);
      expect(cartLinesDiscountsGenerateRun(fixture.input)).toEqual(fixture.expectedOutput);
    });
  }
});
