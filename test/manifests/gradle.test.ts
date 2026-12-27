import { describe, expect, it } from 'vitest';
import { readGradleModules } from '../../src/core/manifests/gradle.ts';
import type { FileFacts } from '../../src/core/types.ts';

const facts: FileFacts = { v: 1, lang: '', loc: 0, errors: 0, defs: [], imports: [], exports: [], refs: [] };

function read(sources: Record<string, string>) {
  const files = new Map(Object.keys(sources).map((path) => [path, facts]));
  return readGradleModules(files, (path) => sources[path] ?? null);
}

const roots = (out: ReturnType<typeof read>) => out.map((m) => [m.name, m.root]);

describe('readGradleModules', () => {
  it('reads the root project and the included projects of a Kotlin settings file', () => {
    const out = read({
      'settings.gradle.kts': 'rootProject.name = "shop"\ninclude(":app", ":core:data")\ninclude("tools")\n',
      'app/src/Main.kt': '',
      'core/data/build.gradle.kts': '',
      'tools/a.txt': '',
    });
    expect(out).toEqual([
      { name: 'shop', root: '', eco: 'gradle', manifest: 'settings.gradle.kts', deps: [] },
      { name: 'app', root: 'app', eco: 'gradle', manifest: 'settings.gradle.kts', deps: [] },
      { name: 'core/data', root: 'core/data', eco: 'gradle', manifest: 'settings.gradle.kts', deps: [] },
      { name: 'tools', root: 'tools', eco: 'gradle', manifest: 'settings.gradle.kts', deps: [] },
    ]);
  });

  it('reads the Groovy form of include without parentheses, over several lines', () => {
    const out = read({
      'settings.gradle': "rootProject.name = 'g'\ninclude ':a',\n        ':b:c', // last\n        'd'\nincludeBuild 'logic'\nincludeFlat 'flat'\n",
      'a/x': '',
      'b/c/x': '',
      'd/x': '',
      'logic/x': '',
      'flat/x': '',
    });
    expect(roots(out)).toEqual([['g', ''], ['a', 'a'], ['b/c', 'b/c'], ['d', 'd']]);
  });

  it('resolves roots against the directory of the settings file and skips directories without files', () => {
    const out = read({
      'android/settings.gradle': "include(\n  ':app',\n  ':gone',\n)\n",
      'android/app/x': '',
      'gone/x': '',
    });
    expect(out).toEqual([{ name: 'app', root: 'android/app', eco: 'gradle', manifest: 'android/settings.gradle', deps: [] }]);
  });

  it('ignores comments, but not comment markers inside strings', () => {
    const out = read({
      'settings.gradle.kts': [
        '// include(":line")',
        '/* include(":block") /* nested */ include(":still") */',
        'val url = "https://example.com/*"; include(":a")',
        'val s = """ // /* """; include(":b")',
        'include(":c") /* */',
      ].join('\n'),
      'settings.gradle': "def u = 'http://x'; include ':d'\ndef r = url =~ /[\"'(]/\n/* /* */ include ':e'\n",
      'line/x': '',
      'block/x': '',
      'still/x': '',
      'a/x': '',
      'b/x': '',
      'c/x': '',
      'd/x': '',
      'e/x': '',
    });
    expect(out.map((m) => m.name)).toEqual(['d', 'e', 'a', 'b', 'c']);
  });

  it('takes dependencies from the build files of the module', () => {
    const out = read({
      'settings.gradle': "rootProject.name = 'r'\ninclude ':app', ':core:data'",
      'build.gradle': "buildscript {\n  dependencies { classpath 'com.android.tools.build:gradle:8.1.0' }\n}\n",
      'app/build.gradle': [
        "plugins { id 'java' }",
        'dependencies {',
        "  implementation project(':core:data')",
        "  testImplementation project(path: ':core:test', configuration: 'x')",
        '  implementation "com.squareup.okhttp3:okhttp:$okhttpVersion"',
        "  runtimeOnly 'org.slf4j:slf4j-api:2.0.0:sources'",
        "  // implementation 'no.no:no:1'",
        '  api("io.ktor:ktor-core:${libs.versions.ktor.get()}") { exclude group: "x", module: "y" }',
        '  implementation "$group:dynamic:1"',
        '  implementation libs.guava',
        '}',
        "task x { doLast { println '12:30:00' } }",
      ].join('\n'),
      'core/data/build.gradle.kts': [
        'kotlin { sourceSets { commonMain { dependencies {',
        '  implementation(project(":app"))',
        '  implementation(testFixtures(project(path = ":core:fixtures")))',
        '  implementation("org.a:b:1.0")',
        '} } } }',
      ].join('\n'),
    });
    expect(out.map((m) => [m.name, m.deps])).toEqual([
      ['r', ['com.android.tools.build:gradle']],
      ['app', ['com.squareup.okhttp3:okhttp', 'core/data', 'core/test', 'io.ktor:ktor-core', 'org.slf4j:slf4j-api']],
      ['core/data', ['app', 'core/fixtures', 'org.a:b']],
    ]);
  });

  it('does not take a name or a path that would need evaluation', () => {
    const out = read({
      'settings.gradle.kts': 'rootProject.name = "x-$suffix"\ninclude(":$name")\ninclude(":a" + x)\nif (rootProject.name == "y") {}\ninclude(":b")',
      'a/x': '',
      'b/x': '',
    });
    expect(roots(out)).toEqual([['b', 'b']]);
  });

  it('reports a project once when both settings files declare it', () => {
    const out = read({ 'settings.gradle': "include ':a'", 'settings.gradle.kts': 'include(":a")', 'a/x': '' });
    expect(out.map((m) => m.manifest)).toEqual(['settings.gradle']);
  });

  it('does not throw on truncated or unreadable manifests', () => {
    expect(read({ 'settings.gradle': 'include(":a", ', 'a/x': '' })).toEqual([]);
    expect(read({ 'settings.gradle': 'rootProject.name = "unterminated\ninclude ":a"', 'a/x': '' }).map((m) => m.name)).toEqual(['a']);
    expect(read({ 'settings.gradle': '/* never closed' })).toEqual([]);
    expect(read({ 'settings.gradle': '"${'.repeat(20_000) })).toEqual([]);
    expect(read({ 'settings.gradle': "include ':a'", 'a/build.gradle': "dependencies {\n implementation 'g:a:1'\n" })[0]!.deps).toEqual(['g:a']);
    expect(readGradleModules(new Map([['settings.gradle', facts]]), () => null)).toEqual([]);
  });

  const depsOf = (file: 'build.gradle' | 'build.gradle.kts', ...body: string[]) =>
    read({ 'settings.gradle': "include ':a'", [`a/${file}`]: ['dependencies {', ...body, '}'].join('\n') })[0]!.deps;

  it('counts coordinates without a version', () => {
    expect(
      depsOf(
        'build.gradle',
        "  implementation 'g:plain'",
        '  api("g.b:in-parentheses")',
        "  api 'g:trailing:'",
        '  implementation "g:piece-" + suffix',
        '  implementation prefix + "g:tail"',
        '  implementation "g:part-$suffix"',
        '  implementation ":no-group"',
      ),
    ).toEqual(['g.b:in-parentheses', 'g:plain']);
  });

  it('does not read a project path as coordinates', () => {
    expect(depsOf('build.gradle', '  implementation project("core:data")', "  implementation project(path: 'x:y')", "  api project ':z'")).toEqual(['core/data', 'x/y', 'z']);
  });

  it('reads map notation in Groovy, with and without parentheses', () => {
    expect(
      depsOf(
        'build.gradle',
        "  implementation group: 'g', name: 'plain', version: '1'",
        "  implementation(group: 'g', name: 'parens', version: '1')",
        "  implementation name: 'reordered', group: 'g'",
        "  implementation group: 'g', name: 'computed', version: libs.versions.x.get()",
        "  implementation group: 'g', version: ver, name: 'between'",
        '  implementation group: "g", name: "interpolated-version", version: "${v}"',
        "  runtimeOnly([group: 'g', name: 'bracketed'])",
      ),
    ).toEqual(['g:between', 'g:bracketed', 'g:computed', 'g:interpolated-version', 'g:parens', 'g:plain', 'g:reordered']);
  });

  it('reads named arguments in Kotlin', () => {
    expect(
      depsOf(
        'build.gradle.kts',
        '  implementation(group = "g", name = "a", version = "1")',
        '  implementation(group = "g", name = "b") {',
        '    exclude(group = "x", module = "y")',
        '  }',
      ),
    ).toEqual(['g:a', 'g:b']);
  });

  it('takes no map notation without a literal group and name in one argument list', () => {
    expect(
      depsOf(
        'build.gradle',
        "  implementation group: groupId, name: 'a'",
        "  implementation group: 'g', name: artifact",
        "  implementation group: 'g', name: 'a-' + suffix",
        '  implementation group: "g", name: "a-$suffix"',
        "  exclude group: 'x', module: 'y'",
        "  implementation group: 'lonely'",
        "  implementation name: 'lonely'",
      ),
    ).toEqual([]);
  });

  it('stays fast on a long run of named arguments', () => {
    expect(depsOf('build.gradle', `  x ${'a: 1, '.repeat(100_000)}group: 'g', name: 'a'`)).toEqual(['g:a']);
  });

  it('takes coordinates from the arguments of configuration calls', () => {
    expect(
      depsOf(
        'build.gradle',
        "  implementation 'g:command'",
        "  api('g:parentheses')",
        "  testImplementation(platform('g:bom:1'))",
        "  implementation enforcedPlatform('g:enforced:1')",
        "  implementation 'g:one', 'g:two'",
        "  add('kapt', 'g:added:1')",
        "  add(kind, 'g:by-reference:1')",
        "  implementation(['g:listed:1', 'g:listed-too:1'])",
        "  integrationTestImplementation 'g:custom-configuration'",
        "  if (ci) { implementation 'g:conditional:1' }",
      ),
    ).toEqual([
      'g:added', 'g:bom', 'g:by-reference', 'g:command', 'g:conditional', 'g:custom-configuration', 'g:enforced',
      'g:listed', 'g:listed-too', 'g:one', 'g:parentheses', 'g:two',
    ]);
    expect(
      depsOf(
        'build.gradle.kts',
        '  implementation("g:a:1")',
        '  testImplementation(platform("g:bom:1"))',
        '  "custom"("g:quoted:1")',
        '  constraints { api("g:constrained:1") { because("CVE:2020-1") } }',
      ),
    ).toEqual(['g:a', 'g:bom', 'g:constrained', 'g:quoted']);
  });

  it('takes no coordinates from other strings with a colon', () => {
    expect(
      depsOf(
        'build.gradle',
        "  implementation('g:a:1') {",
        "    because 'CVE:2020-1'",
        "    exclude 'x:y'",
        "    version { strictly 'r:1'; prefer 'r:2' }",
        "    details 'other:in-closure'",
        '  }',
        "  implementation 'g:b', { details 'other:after-comma' }",
        '  implementation(libs.x) {',
        '    because("CVE:2020-2")',
        '    exclude("x:w")',
        "    version { strictly('r:3'); reject 'r:4' }",
        '  }',
        "  because('CVE:2020-3')",
        "  exclude('x:v')",
        "  def pinned = 'v:defined'",
        "  def noted = note('v:assigned')",
        "  implementation files('libs:local')",
        "  logger.info('v:logged')",
        "  println 'v:printed'",
        "  modules { module('m:old') { replacedBy('m:new') } }",
        "  implementation 'g:after:1'",
      ),
    ).toEqual(['g:a', 'g:after', 'g:b']);
  });

  it('keeps what was declared when the trailing block is not closed', () => {
    expect(depsOf('build.gradle', "  implementation('g:a') {".repeat(20_000))).toEqual(['g:a']);
  });
});
