#!/usr/bin/env node
/* global console, process */
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const vitestBin = resolve("node_modules/vitest/vitest.mjs");
const result = spawnSync(process.execPath, [vitestBin, "list", "--json"], {
	cwd: process.cwd(),
	encoding: "utf8",
	maxBuffer: 8 * 1024 * 1024,
});

if (result.error) throw result.error;
if (result.status !== 0) {
	process.stderr.write(result.stderr);
	process.exit(result.status ?? 1);
}

const tests = JSON.parse(result.stdout);
const normalized = tests.map((test) => ({ ...test, name: test.name.replaceAll(" > ", " ") }));
console.log(JSON.stringify(normalized));
