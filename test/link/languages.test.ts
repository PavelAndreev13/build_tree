import { describe, expect, it } from 'vitest';
import { loadLanguages } from '../../src/core/lang/registry.ts';
import { linkRepo } from '../../src/core/link/link.ts';
import { readModules } from '../../src/core/manifests/index.ts';
import { EdgeFlag } from '../../src/core/types.ts';
import type { FileFacts, ImportFact, ImportResolver, LinkedImport, ModuleFact } from '../../src/core/types.ts';
import { bind, exported, fake, file, imp, module, packageOf, repoOf, shown, star, symbol, whole } from './facts.ts';

// The settings are those the languages ship with. What their imports bind is written out here: the resolvers have tests of their own.
const languages = loadLanguages();
const resolverIds = new Set([...languages.languages.values()].map(({ resolver }) => resolver).filter((id) => id !== ''));

/** Where the bases of every declaration lead: the address and how certain it is, or '?' and the name when nobody knows. */
function bases(files: Record<string, FileFacts>, answers: Record<string, Partial<LinkedImport>> = {}, modules: ModuleFact[] = []): Record<string, string> {
  const resolvers: Record<string, ImportResolver> = Object.assign({}, ...[...resolverIds].map((id) => fake(answers, id)));
  const found: Record<string, string> = {};
  for (const { kind, src, dst, prov, detail } of linkRepo(repoOf(files, modules), languages, resolvers).edges) {
    if (kind === 'inherits') found[src] = dst === null ? `? ${detail}` : `${dst} ${prov}`;
  }
  return found;
}
/** The same with the modules that the manifests among the files declare; `texts` holds the contents of those. */
const basesIn = (files: Record<string, FileFacts>, texts: Record<string, string> = {}): Record<string, string> =>
  bases(files, {}, readModules(new Map(Object.entries(files)), (path) => texts[path] ?? null, languages));
/** Imports on the lines from 1 on. */
const imports = (...facts: ImportFact[]): Partial<FileFacts> => ({ imports: facts.map((fact, i) => ({ ...fact, line: i + 1 })) });

describe('settings of the languages', () => {
  it('say what each of them sees without an import, and how it writes names', () => {
    const settings = [...languages.languages.values()].map(({ id, resolver, scope, ecosystem, nesting, looseNames, order, exportsOnly }) => [id, {
      resolver, scope, ...(ecosystem && { ecosystem }), ...(nesting && { nesting }), ...(looseNames && { looseNames }), ...(order && { order }), ...(exportsOnly && { exportsOnly }),
    }]);
    expect(Object.fromEntries(settings)).toEqual({
      c: { resolver: 'cfamily', scope: 'file' },
      c_sharp: { resolver: '', scope: 'module', looseNames: true },
      cpp: { resolver: 'cfamily', scope: 'file', looseNames: true },
      go: { resolver: 'go', scope: 'dir' },
      java: { resolver: 'jvm', scope: 'package', ecosystem: 'gradle' },
      javascript: { resolver: 'ecmascript', scope: 'file', exportsOnly: true },
      kotlin: { resolver: 'jvm', scope: 'package', ecosystem: 'gradle' },
      objc: { resolver: 'cfamily', scope: 'file' },
      php: { resolver: '', scope: 'dir' },
      python: { resolver: 'python', scope: 'file', nesting: 'own', order: 'text' },
      ruby: { resolver: 'ruby', scope: 'global' },
      rust: { resolver: 'rust', scope: 'file' },
      swift: { resolver: 'swift', scope: 'module', ecosystem: 'swiftpm' },
      tsx: { resolver: 'ecmascript', scope: 'file', exportsOnly: true },
      typescript: { resolver: 'ecmascript', scope: 'file', exportsOnly: true },
    });
  });
});

describe('Ruby', () => {
  it('a module opened in several files is one namespace, inside its bodies and from outside', () => {
    expect(bases({
      'lib/billing/document.rb': file('ruby', ['module Billing', 'class Billing.Document', 'class Billing.Money']),
      'lib/billing/invoice.rb': file('ruby', [
        'module Billing', 'class Billing.Invoice < Document', 'class Billing.Receipt < Billing::Invoice', 'class Billing.Refund < Billing::Document',
      ]),
      'app/reports.rb': file('ruby', ['class Report < Billing::Document', 'class Total < Money']),
    })).toEqual({
      'lib/billing/invoice.rb::Billing.Invoice': 'lib/billing/document.rb::Billing.Document resolved',
      'lib/billing/invoice.rb::Billing.Receipt': 'lib/billing/invoice.rb::Billing.Invoice resolved',
      'lib/billing/invoice.rb::Billing.Refund': 'lib/billing/document.rb::Billing.Document resolved',
      'app/reports.rb::Report': 'lib/billing/document.rb::Billing.Document resolved',
      'app/reports.rb::Total': '? Money',
    });
  });

  it('the namespace that is written around a class comes before a namesake at the top level, unless the name begins with "::"', () => {
    expect(bases({
      'lib/record.rb': file('ruby', ['class Record']),
      'lib/audit/record.rb': file('ruby', ['module Audit', 'class Audit.Record']),
      'lib/audit/entry.rb': file('ruby', ['module Audit', 'class Audit.Entry < Record', 'class Audit.Row < ::Record']),
    })).toEqual({
      'lib/audit/entry.rb::Audit.Entry': 'lib/audit/record.rb::Audit.Record resolved',
      'lib/audit/entry.rb::Audit.Row': 'lib/record.rb::Record resolved',
    });
  });

  it('a class with a compact name finds its module in another file by the full name', () => {
    expect(bases({
      'app/admin/base_controller.rb': file('ruby', ['module Admin', 'class Admin.BaseController']),
      'app/admin/reports_controller.rb': file('ruby', ['methods Admin', 'class Admin.ReportsController < Admin::BaseController']),
    })).toEqual({ 'app/admin/reports_controller.rb::Admin.ReportsController': 'app/admin/base_controller.rb::Admin.BaseController resolved' });
  });

  it('a class with a compact name is itself found in its module as a guess: `Spree::Admin::Page` would look the same', () => {
    expect(bases({
      'app/admin.rb': file('ruby', ['module Admin']),
      'app/admin/page.rb': file('ruby', ['methods Admin', 'class Admin.Page']),
      'app/admin/report.rb': file('ruby', ['methods Admin', 'class Admin.Report < Admin::Page']),
    })).toEqual({ 'app/admin/report.rb::Admin.Report': 'app/admin/page.rb::Admin.Page heuristic' });
  });

  it('of two files with one name the required one is meant', () => {
    const files = {
      'spec/support/client.rb': file('ruby', ['class Client']), 'vendor/client.rb': file('ruby', ['class Client']),
      'spec/api.rb': file('ruby', ['class Api < Client'], imports(imp('client'))), 'spec/web.rb': file('ruby', ['class Web < Client']),
    };
    expect(bases(files, { client: { bindings: [shown(star(whole('vendor/client.rb')))] } })).toEqual({
      'spec/api.rb::Api': 'vendor/client.rb::Client resolved',
      'spec/web.rb::Web': 'spec/support/client.rb::Client heuristic',
    });
  });
});

describe('TypeScript', () => {
  it('interfaces of "declare namespace JSX" extend their neighbours', () => {
    const elements = file('typescript', [
      'export namespace JSX', 'interface JSX.JSXAttributes', 'export interface JSX.HTMLAttributes < JSXAttributes', 'interface JSX.AnchorHTMLAttributes < HTMLAttributes',
      'interface JSX.AudioHTMLAttributes < MediaHTMLAttributes', 'interface JSX.MediaHTMLAttributes < HTMLAttributes', 'export interface JSX.IntrinsicElements',
      'export interface IntrinsicElements < JSX.IntrinsicElements', 'interface Custom < HTMLAttributes',
    ]);
    const base = file('typescript', [
      'export namespace JSX', 'export interface JSX.IntrinsicElements < HonoJSX.IntrinsicElements', 'interface JSX.Anchor < HTMLAttributes',
    ], imports(imp('./elements')));
    const answers = { './elements': { bindings: [bind('HonoJSX', symbol('src/jsx/elements.ts', 'JSX'))] } };
    const at = (name: string) => `src/jsx/elements.ts::${name}`;
    expect(bases({ 'src/jsx/elements.ts': elements, 'src/jsx/base.ts': base }, answers)).toEqual({
      [at('JSX.HTMLAttributes')]: `${at('JSX.JSXAttributes')} resolved`,
      [at('JSX.AnchorHTMLAttributes')]: `${at('JSX.HTMLAttributes')} resolved`,
      [at('JSX.AudioHTMLAttributes')]: `${at('JSX.MediaHTMLAttributes')} resolved`,
      [at('JSX.MediaHTMLAttributes')]: `${at('JSX.HTMLAttributes')} resolved`,
      [at('IntrinsicElements')]: `${at('JSX.IntrinsicElements')} resolved`,
      [at('Custom')]: '? HTMLAttributes',
      // No import brings the namespace of the other file here, so the two are different namespaces.
      'src/jsx/base.ts::JSX.IntrinsicElements': `${at('JSX.IntrinsicElements')} resolved`,
      'src/jsx/base.ts::JSX.Anchor': '? HTMLAttributes',
    });
  });

  it('a class in one block of a namespace does not see what another block keeps to itself', () => {
    // class C {}  export namespace N { class C {}  class Near extends C {} }  export namespace N { export class D extends C {} }
    const blocks = ['class C', 'export namespace N', 'class N.C', 'class N.Near < C', 'export namespace N', 'export class N.D < C'];
    expect(bases({ 'a.ts': file('typescript', blocks) })).toEqual({ 'a.ts::N.Near': 'a.ts::N.C resolved', 'a.ts::N.D': 'a.ts::C resolved' });
  });

  it('a barrel does not show a class that it keeps to itself: the exported namesake behind "export *" is meant', () => {
    const files = {
      'a.ts': file('typescript', ['class Base', 'export class Shown < Base'], imports(imp('./c', { flags: EdgeFlag.reexport | EdgeFlag.star }))),
      'c.ts': file('typescript', ['export class Base', 'class Hidden']),
      'user.ts': file('typescript', ['class U < ns.Base', 'class V < ns.Hidden', 'class W < ns.Shown'], imports(imp('./a'))),
    };
    expect(bases(files, { './c': { bindings: [star(whole('c.ts'), { reach: 'importers' })] }, './a': { bindings: [bind('ns', whole('a.ts'))] } })).toEqual({
      'a.ts::Shown': 'a.ts::Base resolved',
      'user.ts::U': 'c.ts::Base resolved',
      'user.ts::V': '? ns.Hidden',
      'user.ts::W': 'a.ts::Shown resolved',
    });
  });

  it('a barrel seen through "import * as ns" shows what it exports, under the exported names', () => {
    const barrel = file('typescript', ['class LocalStore', 'class Hidden', 'class Plain'], {
      ...imports(imp('./client'), imp('./errors', { flags: EdgeFlag.reexport }), imp('./more', { flags: EdgeFlag.reexport | EdgeFlag.star })),
      ...exported({ Store: 'LocalStore', HttpClient: 'Client', default: 'Plain' }),
    });
    const users = [
      'class A < api.Store', 'class B < api.HttpClient', 'class C < api.NotFound', 'class D < api.Extra', 'class E < api.default',
      'class F < api.Client', 'class G < api.Error404',
    ];
    expect(bases({
      'src/api/index.ts': barrel,
      'src/api/client.ts': file('typescript', ['export class Client']),
      'src/api/errors.ts': file('typescript', ['export class Error404']),
      'src/api/more.ts': file('typescript', ['export class Extra']),
      'src/app.ts': file('typescript', users, imports(imp('./api'))),
    }, {
      './client': { bindings: [bind('Client', symbol('src/api/client.ts', 'Client'))] },
      './errors': { bindings: [bind('NotFound', symbol('src/api/errors.ts', 'Error404'), { reach: 'importers' })] },
      './more': { bindings: [star(whole('src/api/more.ts'), { reach: 'importers' })] },
      './api': { bindings: [bind('api', whole('src/api/index.ts'))] },
    })).toEqual({
      'src/app.ts::A': 'src/api/index.ts::LocalStore resolved',
      'src/app.ts::B': 'src/api/client.ts::Client resolved',
      'src/app.ts::C': 'src/api/errors.ts::Error404 resolved',
      'src/app.ts::D': 'src/api/more.ts::Extra resolved',
      'src/app.ts::E': 'src/api/index.ts::Plain resolved',
      // Imported or renamed by the barrel, but not exported under these names.
      'src/app.ts::F': '? api.Client',
      'src/app.ts::G': '? api.Error404',
    });
  });

});

describe('Python', () => {
  const from = (path: string, name: string): Partial<LinkedImport> => ({ bindings: [shown(bind(name, symbol(path, name)))] });

  it('of "try: from fast import Codec, except ImportError: from slow import Codec" the first is taken, as a guess', () => {
    const app = file('python', ['class Json < Codec', 'class Json.Meta < Codec.Meta'], imports(imp('fast'), imp('slow')));
    const files = { 'app.py': app, 'fast.py': file('python', ['class Codec']), 'slow.py': file('python', ['class Codec', 'class Codec.Meta']) };
    expect(bases(files, { fast: from('fast.py', 'Codec'), slow: from('slow.py', 'Codec') })).toEqual({
      'app.py::Json': 'fast.py::Codec heuristic',
      'app.py::Json.Meta': 'slow.py::Codec.Meta heuristic',
    });
    // The first is a package that is not here. It is still the one that is meant: the second is the fallback for those who do not have it.
    expect(bases(files, { fast: { bindings: [shown(bind('Codec', packageOf('fast', 'python')))] }, slow: from('slow.py', 'Codec') })).toEqual({
      'app.py::Json': '@fast heuristic',
      'app.py::Json.Meta': '@fast heuristic',
    });
  });

  it('a class sees the names of the class it is written in, but not those of the class around that one', () => {
    const outer = ['class Outer', 'class Outer.Base', 'class Outer.Near < Base', 'class Outer.Mid', 'class Outer.Mid.Leaf < Base'];
    expect(bases({ 'a.py': file('python', outer), 'b.py': file('python', [...outer, 'class Base']) })).toEqual({
      'a.py::Outer.Near': 'a.py::Outer.Base resolved',
      'a.py::Outer.Mid.Leaf': '? Base',
      'b.py::Outer.Near': 'b.py::Outer.Base resolved',
      'b.py::Outer.Mid.Leaf': 'b.py::Base resolved',
    });
  });

  it('a nested class does not take a base that its class body declares only further down', () => {
    const model = ['class Model', 'class Model.Inner < Meta', 'class Model.Meta < Meta', 'class Model.After < Meta'];
    const files = { 'pkg/order.py': file('python', model, imports(imp('.base'))), 'pkg/base.py': file('python', ['class Meta']) };
    expect(bases(files, { '.base': from('pkg/base.py', 'Meta') })).toEqual({
      'pkg/order.py::Model.Inner': 'pkg/base.py::Meta resolved',
      'pkg/order.py::Model.Meta': 'pkg/base.py::Meta resolved',
      'pkg/order.py::Model.After': 'pkg/order.py::Model.Meta resolved',
    });
  });

  it('a class called like the class it extends means the imported one', () => {
    expect(bases({
      'app/client.py': file('python', ['class Client < Client', 'class Mock < Client'], imports(imp('.base'))),
      'app/base.py': file('python', ['class Client']),
    }, { '.base': from('app/base.py', 'Client') })).toEqual({
      'app/client.py::Client': 'app/base.py::Client resolved',
      // Below that class the name means the class: it was made last. A guess, because the name has two meanings in this file.
      'app/client.py::Mock': 'app/client.py::Client heuristic',
    });
  });

  it('a nested class called like its base means the base', () => {
    expect(bases({
      'models.py': file('python', ['class Article', 'class Article.Meta < Meta', 'class Note', 'class Note.Meta < Article.Meta'], imports(imp('.base'))),
      'base.py': file('python', ['class Meta']),
    }, { '.base': from('base.py', 'Meta') })).toEqual({
      'models.py::Article.Meta': 'base.py::Meta resolved',
      'models.py::Note.Meta': 'models.py::Article.Meta resolved',
    });
  });
});

describe('C++', () => {
  it('a name with a namespace, which is no node, leads to the last segment as a guess', () => {
    const include = (path: string): Partial<LinkedImport> => ({ bindings: [shown(star(whole(path)))] });
    expect(bases({
      'src/widget.cpp': file('cpp', [
        'class Widget < detail::Counted', 'class Panel < Widget', 'class Dialog < ui::detail::Gone', 'class Menu < Panel::Item', 'class Bar < ::ui::Panel',
      ], imports(imp('widget.h'))),
      'src/widget.h': file('cpp', ['class Options'], imports(imp('counted.h'))),
      'src/counted.h': file('cpp', ['class Counted', 'class Item'], imports(imp('widget.h'))),
    }, { 'widget.h': include('src/widget.h'), 'counted.h': include('src/counted.h') })).toEqual({
      'src/widget.cpp::Widget': 'src/counted.h::Counted heuristic',
      'src/widget.cpp::Panel': 'src/widget.cpp::Widget resolved',
      'src/widget.cpp::Dialog': '? ui::detail::Gone',
      // `Panel` is known and has no `Item`, and "::" says that the name is complete: no namesake is guessed.
      'src/widget.cpp::Menu': '? Panel::Item',
      'src/widget.cpp::Bar': '? ::ui::Panel',
    });
  });
});

describe('PHP', () => {
  const inApp = { pkg: 'App' };

  it('a file sees the neighbours that declare its namespace', () => {
    expect(bases({
      'src/Mailer.php': file('php', ['class Mailer < Service', 'class Fake < Stub'], inApp),
      'src/Service.php': file('php', ['class Service'], inApp),
      'src/Stub.php': file('php', ['class Stub'], { pkg: 'App\\Tests' }),
    })).toEqual({ 'src/Mailer.php::Mailer': 'src/Service.php::Service resolved', 'src/Mailer.php::Fake': '? Stub' });
  });

  it('a name imported by "use" is not the neighbour of that name', () => {
    const logger = file('php', ['class Logger', 'class Store', 'class Exporter'], inApp);
    const uses = imports(imp('Psr\\Log\\Logger', { names: [{ name: 'Logger' }] }), imp('Acme\\Cache', { names: [{ name: 'ArrayStore', alias: 'Store' }] }));
    expect(bases({ 'src/Logger.php': logger, 'src/App.php': file('php', ['class A < Logger', 'class B < Store', 'class C < Exporter'], { ...inApp, ...uses }) })).toEqual({
      'src/App.php::A': '? Logger', 'src/App.php::B': '? Store', 'src/App.php::C': 'src/Logger.php::Exporter resolved',
    });
  });

  it('"\\Countable" is the global one, never a Countable of the namespace that the file declares', () => {
    const declared = ['interface Countable', 'class Basket < \\Countable', 'class Shelf < Countable'];
    expect(bases({ 'src/Basket.php': file('php', declared, inApp) })).toEqual({
      'src/Basket.php::Basket': '? \\Countable', 'src/Basket.php::Shelf': 'src/Basket.php::Countable resolved',
    });
    expect(bases({ 'src/Basket.php': file('php', declared.slice(1), inApp), 'src/Countable.php': file('php', ['interface Countable'], inApp) })).toEqual({
      'src/Basket.php::Basket': '? \\Countable', 'src/Basket.php::Shelf': 'src/Countable.php::Countable resolved',
    });
  });

  it('a class called like its base means the global one', () => {
    expect(bases({ 'src/Exception.php': file('php', ['class Exception < \\Exception', 'class NotFound < Exception'], inApp) })).toEqual({
      'src/Exception.php::Exception': '? \\Exception', 'src/Exception.php::NotFound': 'src/Exception.php::Exception resolved',
    });
  });
});

describe('Java and Kotlin', () => {
  it('see the types of their package in both languages, in every directory of the module and in no other module', () => {
    const shop = { pkg: 'com.acme.shop' };
    expect(bases({
      'core/src/main/java/Order.java': file('java', ['class Order', 'class Draft < Fixture'], shop),
      'core/src/main/kotlin/Cart.kt': file('kotlin', ['class Cart < Order', 'class Basket < Tax'], shop),
      'core/src/main/java/Tax.java': file('java', ['class Tax'], { pkg: 'com.acme.tax' }),
      'core/src/test/java/Fixture.java': file('java', ['class Fixture < Order'], shop),
      'app/src/main/java/Checkout.java': file('java', ['class Checkout < Order'], shop),
    }, {}, [module('core', 'core', 'gradle'), module('app', 'app', 'gradle')])).toEqual({
      'core/src/main/java/Order.java::Draft': 'core/src/test/java/Fixture.java::Fixture resolved',
      'core/src/main/kotlin/Cart.kt::Cart': 'core/src/main/java/Order.java::Order resolved',
      'core/src/main/kotlin/Cart.kt::Basket': '? Tax',
      'core/src/test/java/Fixture.java::Fixture': 'core/src/main/java/Order.java::Order resolved',
      'app/src/main/java/Checkout.java::Checkout': '? Order',
    });
  });

  it('an import on demand is asked after the package', () => {
    const files = {
      'src/a/User.java': file('java', ['class User < List', 'class Admin < Set'], { pkg: 'a', ...imports(imp('b.*')) }),
      'src/a/List.java': file('java', ['class List'], { pkg: 'a' }),
      'src/b/All.java': file('java', ['class List', 'class Set'], { pkg: 'b' }),
    };
    expect(bases(files, { 'b.*': { bindings: [star({ t: 'dir', path: 'src/b' })] } })).toEqual({
      'src/a/User.java::User': 'src/a/List.java::List resolved', 'src/a/User.java::Admin': 'src/b/All.java::Set resolved',
    });
  });
});

describe('Swift', () => {
  const targets = [module('Core', 'Sources/Core', 'swiftpm'), module('App', 'Sources/App', 'swiftpm')];
  const files = {
    'Sources/Core/Model/Entity.swift': file('swift', ['class Entity', 'class Config']),
    'Sources/App/Config.swift': file('swift', ['class Config']),
    'Sources/App/User.swift': file('swift', ['class User < Entity', 'class Settings < Config', 'class Shared < Core.Config'], imports(imp('Core'))),
    'Sources/App/Guest.swift': file('swift', ['class Guest < Entity']),
  };

  it('a target sees itself first, then the targets a file imports, by bare or by qualified name', () => {
    expect(bases(files, { Core: { bindings: [star(packageOf('Core', 'swiftpm')), bind('Core', packageOf('Core', 'swiftpm'))] } }, targets)).toEqual({
      'Sources/App/User.swift::User': 'Sources/Core/Model/Entity.swift::Entity resolved',
      'Sources/App/User.swift::Settings': 'Sources/App/Config.swift::Config resolved',
      'Sources/App/User.swift::Shared': 'Sources/Core/Model/Entity.swift::Config resolved',
      'Sources/App/Guest.swift::Guest': '? Entity',
    });
  });

  it('a package.json inside a target is no border, a directory that stands in for a module is', () => {
    const app = { 'App/A.swift': file('swift', ['class A < B']), 'App/Web/B.swift': file('swift', ['class B']) };
    expect(bases(app, {}, [module('App', 'App', 'swiftpm'), module('web', 'App/Web')])).toEqual({ 'App/A.swift::A': 'App/Web/B.swift::B resolved' });
    expect(bases({ ...app, 'Kit/C.swift': file('swift', ['class C < B']) }, {}, [module('App', 'App', 'folder'), module('Kit', 'Kit', 'folder')])).toEqual({
      'App/A.swift::A': 'App/Web/B.swift::B heuristic', 'Kit/C.swift::C': '? B',
    });
  });
});

describe('an application for Apple platforms, whose files only the Xcode project lists', () => {
  const app = {
    'App/Screens/Home.swift': file('swift', ['class Home < Screen', 'class Shop < Store']), 'App/Screen.swift': file('swift', ['class Screen']),
    'Kit/Store.swift': file('swift', ['class Store']), 'Kit/Cache.swift': file('swift', ['class Cache < Store']),
  };
  const guessed = {
    'App/Screens/Home.swift::Home': 'App/Screen.swift::Screen heuristic', 'App/Screens/Home.swift::Shop': '? Store', 'Kit/Cache.swift::Cache': 'Kit/Store.swift::Store heuristic',
  };

  it('each of its directories is a scope of its own, and what it gives is a guess', () => {
    expect(basesIn(app)).toEqual(guessed);
  });

  it('a package.json in the root of the repository changes nothing', () => {
    expect(basesIn({ ...app, 'package.json': file('json'), 'web/index.ts': file('typescript') }, { 'package.json': '{"name": "site"}' })).toEqual(guessed);
  });

  it('neither does a small Swift package with build tools, which itself is certain', () => {
    const tools = {
      'BuildTools/Package.swift': file('swift'), 'BuildTools/Sources/Lint/Rule.swift': file('swift', ['class Rule', 'class Screen']),
      'BuildTools/Sources/Lint/Names.swift': file('swift', ['class Names < Rule']),
    };
    const manifest = 'let package = Package(name: "BuildTools", targets: [.target(name: "Lint")])';
    expect(basesIn({ ...app, ...tools }, { 'BuildTools/Package.swift': manifest })).toEqual({
      ...guessed, 'BuildTools/Sources/Lint/Names.swift::Names': 'BuildTools/Sources/Lint/Rule.swift::Rule resolved',
    });
  });
});

describe('C#', () => {
  it('a base with its namespace leads to the last segment as a guess, a name bound by "using" to nothing', () => {
    expect(bases({
      'src/Routing/Route.cs': file('c_sharp', ['class Route', 'class Log'], { pkg: 'Contoso.Web.Routing' }),
      'src/Pages/Page.cs': file('c_sharp', [
        'class Page < Contoso.Web.Routing.Route', 'class Tab < Route', 'class Trace < Log',
      ], imports(imp('Contoso.Diagnostics.Logger', { alias: 'Log' }))),
    })).toEqual({
      'src/Pages/Page.cs::Page': 'src/Routing/Route.cs::Route heuristic',
      'src/Pages/Page.cs::Tab': 'src/Routing/Route.cs::Route heuristic',
      'src/Pages/Page.cs::Trace': '? Log',
    });
  });
});

describe('C# projects, whose manifests nobody reads', () => {
  const files = {
    'src/Pages/Page.cs': file('c_sharp', ['class Page < Component', 'class Probe < Fixture']), 'src/Component.cs': file('c_sharp', ['class Component']),
    'tests/Fixture.cs': file('c_sharp', ['class Fixture < Contoso.Component']),
  };

  it('see the files of their top-level directory, as a guess, with a stray package.json as without it', () => {
    const guessed = {
      'src/Pages/Page.cs::Page': 'src/Component.cs::Component heuristic', 'src/Pages/Page.cs::Probe': '? Fixture', 'tests/Fixture.cs::Fixture': '? Contoso.Component',
    };
    expect(basesIn(files)).toEqual(guessed);
    expect(basesIn({ ...files, 'package.json': file('json') }, { 'package.json': '{"name": "assets"}' })).toEqual(guessed);
  });
});

describe('a constructor, which Java, C# and C++ call like its class', () => {
  it('is not the base of a class nested in that class: the base is the class', () => {
    const nested = ['class Outer', 'constructor Outer.Outer', 'class Outer.Inner < Outer'];
    const gradle = [module('app', '', 'gradle')];
    expect(bases({ 'p/Outer.java': file('java', nested, { pkg: 'p' }) }, {}, gradle)).toEqual({ 'p/Outer.java::Outer.Inner': 'p/Outer.java::Outer resolved' });
    expect(bases({ 'Shape.cs': file('c_sharp', ['class Shape', 'constructor Shape.Shape', 'class Shape.Circle < Shape']) })).toEqual({
      'Shape.cs::Shape.Circle': 'Shape.cs::Shape resolved',
    });
    expect(bases({ 'node.cpp': file('cpp', ['struct Node', 'constructor Node.Node', 'struct Node.Leaf < Node']) })).toEqual({
      'node.cpp::Node.Leaf': 'node.cpp::Node resolved',
    });
  });

  it('is not the base in a closed hierarchy: abstract class Result { private Result() {} static final class Ok extends Result {} }', () => {
    const closed = ['class Result', 'constructor Result.Result', 'class Result.Ok < Result', 'class Result.Failed < Result'];
    expect(bases({ 'p/Result.java': file('java', closed, { pkg: 'p' }) }, {}, [module('app', '', 'gradle')])).toEqual({
      'p/Result.java::Result.Ok': 'p/Result.java::Result resolved', 'p/Result.java::Result.Failed': 'p/Result.java::Result resolved',
    });
  });

  it('is not the base when the class has several of them either', () => {
    const overloaded = ['class Outer', 'constructor Outer.Outer+1111', 'constructor Outer.Outer+2222', 'class Outer.Inner < Outer'];
    expect(bases({ 'p/Outer.java': file('java', overloaded, { pkg: 'p' }) }, {}, [module('app', '', 'gradle')])).toEqual({
      'p/Outer.java::Outer.Inner': 'p/Outer.java::Outer resolved',
    });
  });
});

describe('Go beside npm', () => {
  it('the import "errors" is not the npm package called errors', () => {
    const files = {
      'package.json': file(''), 'packages/errors/index.ts': file('typescript', ['class Base']),
      'cmd/main.go': file('go', ['struct Failure < errors.Error', 'struct Local < Base'], { pkg: 'main', ...imports(imp('errors')) }),
    };
    const answers = { errors: { targets: [{ to: packageOf('errors', 'go'), prov: 'syntax' as const }], bindings: [bind('errors', packageOf('errors', 'go'))] } };
    const modules = [module('errors', 'packages/errors')];
    expect(bases(files, answers, modules)).toEqual({ 'cmd/main.go::Failure': '@errors+go syntax', 'cmd/main.go::Local': '? Base' });
    const graph = linkRepo(repoOf(files, modules), languages, fake(answers, 'go'));
    expect(graph.edges.filter(({ kind }) => kind === 'imports')).toMatchObject([{ src: 'cmd/main.go', dst: '@errors+go', prov: 'syntax' }]);
    expect(graph.nodes.filter(({ addr }) => addr.startsWith('@')).map(({ addr, kind }) => [addr, kind])).toEqual([['@errors', 'module'], ['@errors+go', 'external']]);
  });
});
