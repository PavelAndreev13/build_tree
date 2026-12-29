import { describe, expect, it } from 'vitest';
import { cfamilyResolver } from '../../src/core/link/resolvers/cfamily.ts';
import { EdgeFlag } from '../../src/core/types.ts';
import type { FileFacts, LinkedImport, ModuleFact, RepoView, Target } from '../../src/core/types.ts';
import { file, folder, imp, module, none, orders, packageOf, star, whole } from './facts.ts';

const LANGUAGES: Readonly<Record<string, string>> = { c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', m: 'objc' };

interface Rest {
  modules?: ModuleFact[];
  /** Contents of the files that are read. They need no place in the list of paths. */
  texts?: Record<string, string>;
  /** Files whose facts say more than the language that belongs to the extension. */
  facts?: Record<string, FileFacts>;
}

function repoOf(paths: readonly string[], { modules = [], texts = {}, facts = {} }: Rest = {}): RepoView {
  const files = new Map<string, FileFacts>();
  for (const path of [...paths, ...Object.keys(texts), ...Object.keys(facts)]) {
    files.set(path, facts[path] ?? file(LANGUAGES[path.split('.').at(-1)!] ?? ''));
  }
  const dirs = new Set(['']);
  for (const path of files.keys()) for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) dirs.add(path.slice(0, at));
  return { files, dirs, modules, readText: (path) => texts[path] ?? null };
}

/** What the import of `spec` in the file `from` gives. Without a form it is an include with quotes. */
function link(repo: RepoView, from: string, spec: string, form?: string): LinkedImport {
  const fact = imp(spec, { flags: EdgeFlag.star, ...(form === undefined ? {} : { form }) });
  return cfamilyResolver.link(from, fact, repo, cfamilyResolver.prepare(repo));
}

/** The four answers there are, whole: the edge and the names it brings. */
const certain = (to: Target): LinkedImport => ({ targets: [{ to, prov: 'resolved' }], bindings: [star(to, { reach: 'both' })] });
const guess = (to: Target): LinkedImport => ({ targets: [{ to, prov: 'heuristic' }], bindings: [star(to, { reach: 'both', prov: 'heuristic' })] });
const external = (name: string, spec = name): LinkedImport => ({
  targets: [{ to: packageOf(name), prov: 'syntax', ...(spec === name ? {} : { detail: spec }) }],
  bindings: [],
});
const missing = (spec: string): LinkedImport => ({ targets: [{ to: none, prov: 'syntax', detail: spec }], bindings: [] });

it('has the id that language.json names', () => {
  expect(cfamilyResolver.id).toBe('cfamily');
});

describe('quotes', () => {
  const quoted = (paths: string[], spec: string, from = paths[0]!) => link(repoOf([...paths, from]), from, spec);

  describe('the folder of the including file', () => {
    it('is certain', () => {
      expect(quoted(['src/app.cpp', 'src/app.h'], 'app.h')).toEqual(certain(whole('src/app.h')));
      expect(quoted(['src/app.cpp', 'src/net/socket.hpp'], 'net/socket.hpp')).toEqual(certain(whole('src/net/socket.hpp')));
    });

    it('is where "." and ".." start', () => {
      expect(quoted(['src/app/app.cpp', 'src/net/socket.hpp'], '../net/socket.hpp')).toEqual(certain(whole('src/net/socket.hpp')));
      expect(quoted(['src/app.cpp', 'src/app.h'], './app.h')).toEqual(certain(whole('src/app.h')));
      expect(quoted(['src/app.cpp', 'src/b.h', 'src/a/deep/c.h'], 'a/deep/../../b.h')).toEqual(certain(whole('src/b.h')));
      expect(quoted(['src/app.cpp', 'src/b.h'], '../src/.//b.h')).toEqual(certain(whole('src/b.h')));
      expect(quoted(['main.cpp', 'log.h'], './log.h')).toEqual(certain(whole('log.h')));
    });

    it('is only a guess when the path goes through a folder that is not there, because the system walks it name by name', () => {
      expect(quoted(['src/app.cpp', 'src/b.h'], 'gen/../b.h')).toEqual(guess(whole('src/b.h')));
      expect(quoted(['src/app.cpp', 'src/b.h', 'src/a/c.h'], 'a/gen/../../b.h')).toEqual(guess(whole('src/b.h')));
      expect(quoted(['src/app.cpp', 'src/b.h'], 'b.h/../b.h')).toEqual(guess(whole('src/b.h')));
      expect(quoted(['src/app.cpp', 'src/b.h'], 'b.h/.')).toEqual(guess(whole('src/b.h')));
    });

    it('comes before every other folder', () => {
      expect(quoted(['src/a/a.cpp', 'src/a/log.h', 'src/log.h', 'log.h'], 'log.h')).toEqual(certain(whole('src/a/log.h')));
    });

    it('holds files of any kind, with a language or without', () => {
      expect(quoted(['src/app.cpp', 'src/commands.def'], 'commands.def')).toEqual(certain(whole('src/commands.def')));
      expect(quoted(['src/app.cpp', 'src/table.inc'], 'table.inc')).toEqual(certain(whole('src/table.inc')));
      expect(quoted(['test/os-test.cpp', 'src/os.cpp'], '../src/os.cpp')).toEqual(certain(whole('src/os.cpp')));
    });

    it('is taken by the letter: another case is another file', () => {
      expect(quoted(['src/app.cpp', 'src/App.h'], 'app.h')).toEqual(missing('app.h'));
    });

    it('is reached by a backslash as by a slash', () => {
      expect(quoted(['src/app.cpp', 'src/win/pipe.h'], 'win\\pipe.h')).toEqual(certain(whole('src/win/pipe.h')));
      expect(quoted(['src/app/app.cpp', 'src/log.h'], '..\\log.h')).toEqual(certain(whole('src/log.h')));
    });

    it('may answer with the including file itself, as the compiler would', () => {
      expect(quoted(['src/table.h'], 'table.h')).toEqual(certain(whole('src/table.h')));
    });
  });

  describe('the folders above', () => {
    it('are a guess, because only the build knows where it searches', () => {
      expect(quoted(['src/net/tcp/socket.cpp', 'src/util/log.h'], 'util/log.h')).toEqual(guess(whole('src/util/log.h')));
      expect(quoted(['src/net/socket.cpp', 'config.h'], 'config.h')).toEqual(guess(whole('config.h')));
    });

    it('have the usual places of headers beside them', () => {
      expect(quoted(['test/a.cpp', 'include/lib/a.h'], 'lib/a.h')).toEqual(guess(whole('include/lib/a.h')));
      expect(quoted(['test/a.cpp', 'src/a.h'], 'a.h')).toEqual(guess(whole('src/a.h')));
      expect(quoted(['lib/a.cpp', 'lib/include/a.h'], 'a.h')).toEqual(guess(whole('lib/include/a.h')));
    });

    it('are asked from the nearest up, in each the folder itself, then include, then src', () => {
      const all = ['p/q/a.cpp', 'p/x.h', 'p/include/x.h', 'p/src/x.h', 'x.h', 'include/x.h', 'src/x.h'];
      for (let left = all.slice(1); left.length > 0; left = left.slice(1)) {
        expect(quoted([all[0]!, ...left], 'x.h')).toEqual(guess(whole(left[0]!)));
      }
    });

    it('are places to start from for ".." too', () => {
      expect(quoted(['src/a/b/c.cpp', 'common/x.h'], '../common/x.h')).toEqual(guess(whole('common/x.h')));
      expect(quoted(['p/a/b/c/d.cpp', 'p/common/x.h'], '../../common/x.h')).toEqual(guess(whole('p/common/x.h')));
    });
  });

  describe('a file that ends as the include says', () => {
    it('is a guess when it is the only one', () => {
      expect(quoted(['app/main.cpp', 'libs/net/wire/packet.h'], 'packet.h')).toEqual(guess(whole('libs/net/wire/packet.h')));
      expect(quoted(['app/main.cpp', 'libs/net/wire/packet.h'], 'wire/packet.h')).toEqual(guess(whole('libs/net/wire/packet.h')));
    });

    it('must end with whole names', () => {
      expect(quoted(['app/main.cpp', 'libs/net/bigpacket.h'], 'packet.h')).toEqual(missing('packet.h'));
      expect(quoted(['app/main.cpp', 'libs/hardwire/packet.h'], 'wire/packet.h')).toEqual(missing('wire/packet.h'));
    });

    it('of several is the one that shares the longest beginning of the path', () => {
      const paths = ['a/x/y/main.cpp', 'a/x/z/deep/log.h', 'a/w/log.h', 'b/d/log.h'];
      expect(quoted(paths, 'log.h')).toEqual(guess(whole('a/x/z/deep/log.h')));
      expect(quoted(paths, 'log.h', 'b/c/other.cpp')).toEqual(guess(whole('b/d/log.h')));
    });

    it('stays open when several are equally near', () => {
      expect(quoted(['app/main.cpp', 'a/log.h', 'b/log.h'], 'log.h')).toEqual(missing('log.h'));
      expect(quoted(['app/main.cpp', 'app/a/log.h', 'app/b/log.h', 'c/log.h'], 'log.h')).toEqual(missing('log.h'));
    });

    it('is never the including file itself, and the others are counted without it', () => {
      const paths = ['lib/a/net/log.h', 'lib/b/net/log.h', 'lib/c/net/log.h'];
      expect(quoted(paths.slice(0, 1), 'net/log.h')).toEqual(missing('net/log.h'));
      expect(quoted(paths.slice(0, 2), 'net/log.h')).toEqual(guess(whole('lib/b/net/log.h')));
      expect(quoted(paths, 'net/log.h')).toEqual(missing('net/log.h'));
    });

    it('is not a header of the standard library, although the name is one', () => {
      expect(quoted(['app/main.cpp', 'compat/string.h'], 'string.h')).toEqual(guess(whole('compat/string.h')));
      expect(quoted(['app/main.cpp', 'a/string.h', 'b/string.h'], 'string.h')).toEqual(missing('string.h'));
    });
  });

  it('lead to the standard library when no file has the name', () => {
    expect(quoted(['src/app.cpp'], 'vector')).toEqual(external('std', 'vector'));
    expect(quoted(['src/app.cpp'], 'stdio.h')).toEqual(external('std', 'stdio.h'));
  });

  it('never lead to an external package otherwise', () => {
    expect(quoted(['src/app.cpp'], 'config.h')).toEqual(missing('config.h'));
    expect(quoted(['src/app.cpp'], 'absl/strings/str_cat.h')).toEqual(missing('absl/strings/str_cat.h'));
  });

  it('stay open when the path leaves the repository, although a file inside ends like it', () => {
    expect(quoted(['src/app.cpp', 'x.h', 'src/x.h'], '../../x.h')).toEqual(missing('../../x.h'));
    expect(quoted(['src/app.cpp', 'src/usr/x.h'], '/usr/x.h')).toEqual(missing('/usr/x.h'));
  });
});

describe('angle brackets', () => {
  const angled = (paths: string[], spec: string, from = paths[0]!) => link(repoOf([...paths, from]), from, spec, 'system');

  it('name the standard library first, whatever files the repository has', () => {
    expect(angled(['src/app.cpp'], 'vector')).toEqual(external('std', 'vector'));
    expect(angled(['src/app.cpp'], 'cstdio')).toEqual(external('std', 'cstdio'));
    expect(angled(['src/app.cpp', 'src/string.h', 'include/string.h'], 'string.h')).toEqual(external('std', 'string.h'));
    expect(angled(['src/app.cpp', 'src/version'], 'version')).toEqual(external('std', 'version'));
  });

  it('find a file of the repository in the folders around the including file, which is a guess', () => {
    expect(angled(['src/format.cpp', 'include/fmt/core.h'], 'fmt/core.h')).toEqual(guess(whole('include/fmt/core.h')));
    expect(angled(['examples/app.cpp', 'client.h'], 'client.h')).toEqual(guess(whole('client.h')));
    expect(angled(['src/app.cpp', 'src/client.h'], 'client.h')).toEqual(guess(whole('src/client.h')));
    expect(angled(['src/app.cpp', 'src/old/fmt/core.h', 'src/include/fmt/core.h'], 'fmt/core.h')).toEqual(guess(whole('src/include/fmt/core.h')));
  });

  it('find a file by the end of its path only when they name its folder', () => {
    const paths = ['app/main.cpp', 'libs/net/include/wire/packet.h'];
    expect(angled(paths, 'wire/packet.h')).toEqual(guess(whole('libs/net/include/wire/packet.h')));
    expect(angled(paths, 'packet.h')).toEqual(external('packet.h'));
  });

  it('stay open when several files are equally near, because one of them is meant', () => {
    const paths = ['drivers/net.cpp', 'arch/arm/include/asm/io.h', 'arch/x86/include/asm/io.h', 'arch/x86/kernel/cpu.cpp'];
    expect(angled(paths, 'asm/io.h')).toEqual(missing('asm/io.h'));
    expect(angled(paths, 'asm/io.h', 'arch/x86/kernel/cpu.cpp')).toEqual(guess(whole('arch/x86/include/asm/io.h')));
  });

  it('lead out of a file that has the name of the header it wraps', () => {
    expect(angled(['adapters/poll.h'], 'poll.h')).toEqual(external('poll.h'));
    expect(angled(['compat/sys/types.h'], 'sys/types.h')).toEqual(external('sys', 'sys/types.h'));
    expect(angled(['compat/sys/types.h', 'port/sys/types.h'], 'sys/types.h')).toEqual(guess(whole('port/sys/types.h')));
    expect(angled(['adapters/poll.h', 'poll.h'], 'poll.h')).toEqual(guess(whole('poll.h')));
  });

  it('lead to an external package under the first name of the path otherwise', () => {
    expect(angled(['src/app.cpp'], 'boost/asio.hpp')).toEqual(external('boost', 'boost/asio.hpp'));
    expect(angled(['src/app.cpp'], 'sys/types.h')).toEqual(external('sys', 'sys/types.h'));
    expect(angled(['src/app.cpp'], 'sys\\types.h')).toEqual(external('sys', 'sys\\types.h'));
  });

  it('lead to one under the name of the header when there is no path', () => {
    expect(angled(['src/app.cpp'], 'winsock2.h')).toEqual(external('winsock2.h'));
    expect(angled(['src/app.cpp'], 'QCoreApplication')).toEqual(external('QCoreApplication'));
  });

  it('stay open when the text is a path to somewhere and not the name of a package', () => {
    for (const spec of ['../x.h', '..', '.', './x.h', '/usr/include/x.h', 'C:\\sdk\\x.h', '']) {
      expect(angled(['src/app.cpp'], spec)).toEqual(missing(spec));
    }
  });
});

it.each(['src/a.c', 'src/a.cpp'])('a form that the language does not have leaves the import of %s open', (from) => {
  const repo = repoOf([from, 'src/x.h']);
  for (const spec of ['std', 'UIKit', 'x', 'x.h']) expect(link(repo, from, spec, 'module')).toEqual(missing(spec));
});

it('a macro in place of the path leaves the import open and is shown', () => {
  const repo = repoOf(['src/app.cpp', 'src/LOCAL_CONFIG']);
  expect(link(repo, 'src/app.cpp', 'LOCAL_CONFIG', 'macro')).toEqual(missing('LOCAL_CONFIG'));
  expect(link(repo, 'src/app.cpp', 'PLATFORM_HEADER(socket)', 'macro')).toEqual(missing('PLATFORM_HEADER(socket)'));
});

describe('C', () => {
  const fromC = (paths: string[], spec: string, form?: string) => link(repoOf(['src/queue.c', ...paths]), 'src/queue.c', spec, form);

  it.each([
    'assert.h', 'complex.h', 'ctype.h', 'errno.h', 'fenv.h', 'float.h', 'inttypes.h', 'iso646.h', 'limits.h', 'locale.h', 'math.h',
    'setjmp.h', 'signal.h', 'stdalign.h', 'stdarg.h', 'stdatomic.h', 'stdbit.h', 'stdbool.h', 'stdckdint.h', 'stddef.h', 'stdint.h',
    'stdio.h', 'stdlib.h', 'stdnoreturn.h', 'string.h', 'tgmath.h', 'threads.h', 'time.h', 'uchar.h', 'wchar.h', 'wctype.h',
  ])('has %s in its standard library', (header) => {
    expect(fromC([], header, 'system')).toEqual(external('std', header));
    expect(fromC([], header)).toEqual(external('std', header));
  });

  it('has them whatever files the repository has', () => {
    expect(fromC(['src/string.h', 'include/string.h'], 'string.h', 'system')).toEqual(external('std', 'string.h'));
  });

  it('takes a header of C++ for the standard library when no file has the name: a header of C++ may look like one of C', () => {
    expect(fromC([], 'vector', 'system')).toEqual(external('std', 'vector'));
    expect(fromC([], 'cstdint', 'system')).toEqual(external('std', 'cstdint'));
    expect(fromC([], 'cstdint')).toEqual(external('std', 'cstdint'));
    expect(fromC(['include/queue'], 'queue', 'system')).toEqual(guess(whole('include/queue')));
  });

  it('names the headers of POSIX and of the system by themselves', () => {
    for (const header of ['unistd.h', 'pthread.h', 'windows.h']) expect(fromC([], header, 'system')).toEqual(external(header));
    expect(fromC([], 'sys/types.h', 'system')).toEqual(external('sys', 'sys/types.h'));
  });

  it('finds a header in brackets by the end of its path only when they name its folder', () => {
    expect(fromC(['lib/net/packet.h'], 'net/packet.h', 'system')).toEqual(guess(whole('lib/net/packet.h')));
    expect(fromC(['lib/net/packet.h'], 'packet.h', 'system')).toEqual(external('packet.h'));
  });

  it('includes what is there, whatever language it is', () => {
    expect(fromC(['src/queue.hpp'], 'queue.hpp')).toEqual(certain(whole('src/queue.hpp')));
    expect(fromC(['src/impl.c'], 'impl.c')).toEqual(certain(whole('src/impl.c')));
    expect(fromC(['src/commands.def'], 'commands.def')).toEqual(certain(whole('src/commands.def')));
  });

  it('finds the headers of a kernel below the include folder of its root', () => {
    expect(fromC(['include/linux/list.h'], 'linux/list.h', 'system')).toEqual(guess(whole('include/linux/list.h')));
  });
});

describe.each(['Kit/a.c', 'Kit/b.cpp', 'Kit/Kit.h'])('a framework of the repository, asked for by %s', (from) => {
  const both = [undefined, 'system'];

  it('has its headers wherever they lie in the sources', () => {
    const pod = repoOf([from, 'Kit/Core/KTBase.h'], { texts: { 'Kit.podspec': "s.source_files = 'Kit/**/*.{h,m}'" } });
    const target = repoOf([from, 'Kit/Core/KTBase.h'], { modules: [module('Kit', 'Kit', 'swiftpm')] });
    const built = repoOf([from, 'Vendor/Kit.framework/Headers/KTBase.h']);
    for (const form of both) {
      expect(link(pod, from, 'Kit/KTBase.h', form)).toEqual(guess(whole('Kit/Core/KTBase.h')));
      expect(link(target, from, 'Kit/KTBase.h', form)).toEqual(guess(whole('Kit/Core/KTBase.h')));
      expect(link(built, from, 'Kit/KTBase.h', form)).toEqual(guess(whole('Vendor/Kit.framework/Headers/KTBase.h')));
      expect(link(pod, from, 'Kit/Gone.h', form)).toEqual(missing('Kit/Gone.h'));
    }
  });

  it('is not every folder with a header of its own name', () => {
    const repo = repoOf([from, 'sys/sys.h', 'sys/arm/types.h']);
    expect(link(repo, from, 'sys/types.h', 'system')).toEqual(external('sys', 'sys/types.h'));
    expect(link(repo, from, 'sys/types.h')).toEqual(missing('sys/types.h'));
  });
});

describe('Objective-C', () => {
  const swiftTarget = (name: string, root: string): ModuleFact => module(name, root, 'swiftpm');
  /** What a reader of Swift packages knows a target by. */
  const target = (name: string): Target => packageOf(name, 'swiftpm');
  const from = 'App/main.m';
  const quoted = (repo: RepoView, spec: string, asking = from) => link(repo, asking, spec);
  const angled = (repo: RepoView, spec: string, asking = from) => link(repo, asking, spec, 'system');
  const imported = (repo: RepoView, spec: string, asking = from) => link(repo, asking, spec, 'module');

  describe('quotes', () => {
    it('find the file beside, then around, then by the end of its path', () => {
      expect(quoted(repoOf([from, 'App/AppDelegate.h']), 'AppDelegate.h')).toEqual(certain(whole('App/AppDelegate.h')));
      expect(quoted(repoOf([from, 'Config.h']), 'Config.h')).toEqual(guess(whole('Config.h')));
      expect(quoted(repoOf([from, 'Net/Core/ABCSession.h']), 'ABCSession.h')).toEqual(guess(whole('Net/Core/ABCSession.h')));
      expect(quoted(repoOf([from, 'A/ABCSession.h', 'B/ABCSession.h']), 'ABCSession.h')).toEqual(missing('ABCSession.h'));
    });

    it('mean the Swift module of a header that the Swift compiler writes', () => {
      const repo = repoOf([from], { modules: [swiftTarget('Billing', 'Sources/Billing'), swiftTarget('my-tools', 'Sources/my-tools')] });
      expect(quoted(repo, 'Billing-Swift.h')).toEqual(guess(target('Billing')));
      expect(quoted(repo, 'Billing/Billing-Swift.h')).toEqual(guess(target('Billing')));
      expect(quoted(repo, 'my_tools-Swift.h')).toEqual(guess(target('my-tools')));
      expect(quoted(repo, 'App-Swift.h')).toEqual(missing('App-Swift.h'));
      expect(quoted(repo, 'App/App-Swift.h')).toEqual(missing('App/App-Swift.h'));
    });

    it('take such a header from the repository when it is there', () => {
      const repo = repoOf([from, 'Generated/Billing-Swift.h'], { modules: [swiftTarget('Billing', 'Sources/Billing')] });
      expect(quoted(repo, 'Billing-Swift.h')).toEqual(guess(whole('Generated/Billing-Swift.h')));
    });

    it('may name a framework too', () => {
      const repo = repoOf([from, 'ABCNet/Core/ABCSession.h'], { modules: [swiftTarget('ABCNet', 'ABCNet')] });
      expect(quoted(repo, 'UIKit/UIKit.h')).toEqual(external('UIKit', 'UIKit/UIKit.h'));
      expect(quoted(repo, 'ABCNet/ABCSession.h')).toEqual(guess(whole('ABCNet/Core/ABCSession.h')));
      expect(quoted(repoOf([from, 'Network/Network.h', 'Network/Core/ABCSession.h']), 'Network/ABCSession.h')).toEqual(external('Network', 'Network/ABCSession.h'));
    });

    it('lead to the standard library for its headers and never to another external package', () => {
      expect(quoted(repoOf([from]), 'stdio.h')).toEqual(external('std', 'stdio.h'));
      expect(quoted(repoOf([from]), 'AFNetworking/AFNetworking.h')).toEqual(missing('AFNetworking/AFNetworking.h'));
      expect(quoted(repoOf([from]), 'os')).toEqual(missing('os'));
    });
  });

  describe('angle brackets', () => {
    it('name the standard libraries of C and C++', () => {
      expect(angled(repoOf([from]), 'stdio.h')).toEqual(external('std', 'stdio.h'));
      expect(angled(repoOf([from]), 'vector')).toEqual(external('std', 'vector'));
    });

    it('name a framework of Apple before any file with that path', () => {
      const repo = repoOf([from, 'Network/Network.h', 'App/objc/runtime.h']);
      expect(angled(repo, 'UIKit/UIKit.h')).toEqual(external('UIKit', 'UIKit/UIKit.h'));
      expect(angled(repo, 'Network/Network.h')).toEqual(external('Network', 'Network/Network.h'));
      expect(angled(repo, 'objc/runtime.h')).toEqual(external('objc', 'objc/runtime.h'));
      expect(angled(repo, 'os/log.h')).toEqual(external('os', 'os/log.h'));
    });

    it('find a file by the path they write', () => {
      expect(angled(repoOf([from, 'ABCNet/ABCSession.h']), 'ABCNet/ABCSession.h')).toEqual(guess(whole('ABCNet/ABCSession.h')));
      expect(angled(repoOf([from, 'Lib/include/ABCNet/ABCSession.h']), 'ABCNet/ABCSession.h')).toEqual(guess(whole('Lib/include/ABCNet/ABCSession.h')));
      const both = repoOf([from, 'App/include/ABCNet/ABCSession.h', 'App/Old/ABCNet/ABCSession.h']);
      expect(angled(both, 'ABCNet/ABCSession.h')).toEqual(guess(whole('App/include/ABCNet/ABCSession.h')));
    });

    it('find a header without a path only in the folders around', () => {
      expect(angled(repoOf([from, 'include/mylib.h']), 'mylib.h')).toEqual(guess(whole('include/mylib.h')));
      expect(angled(repoOf([from, 'Lib/Core/mylib.h']), 'mylib.h')).toEqual(external('mylib.h'));
      expect(angled(repoOf([from]), 'TargetConditionals.h')).toEqual(external('TargetConditionals.h'));
    });

    it('lead to an external framework otherwise', () => {
      expect(angled(repoOf([from]), 'AFNetworking/AFNetworking.h')).toEqual(external('AFNetworking', 'AFNetworking/AFNetworking.h'));
    });

    it('mean the Swift module of a header that the Swift compiler writes', () => {
      const repo = repoOf([from, 'Pay/Pay.h'], { modules: [swiftTarget('Billing', 'Sources/Billing')] });
      expect(angled(repo, 'Billing/Billing-Swift.h')).toEqual(guess(target('Billing')));
      expect(angled(repo, 'Pay/Pay-Swift.h')).toEqual(missing('Pay/Pay-Swift.h'));
      expect(angled(repo, 'App/App-Swift.h')).toEqual(missing('App/App-Swift.h'));
    });
  });

  /** Built, a framework has its headers in one folder; in the sources they lie wherever the authors want. */
  describe('a framework of the repository', () => {
    const session = 'ABCNet/ABCSession.h';

    it('is a target of a Swift package, under the name the compiler gives it', () => {
      const repo = repoOf([from, 'Lib/Core/ABCSession.h'], { modules: [swiftTarget('ABCNet', 'Lib'), swiftTarget('abc-tools', 'Lib')] });
      expect(angled(repo, session)).toEqual(guess(whole('Lib/Core/ABCSession.h')));
      expect(angled(repo, 'abc_tools/ABCSession.h')).toEqual(guess(whole('Lib/Core/ABCSession.h')));
    });

    it('is a pod, whose folders are those of its sources', () => {
      const texts = {
        'Lib/ABCNet.podspec': "Pod::Spec.new do |s|\n  s.source_files = 'Net/**/*.{h,m}'\nend\n",
        'Lib/ABC-UI.podspec': "Pod::Spec.new do |s|\n  s.source_files = 'UI/**/*.{h,m}'\nend\n",
      };
      const repo = repoOf([from, 'Lib/ABCSession.h', 'Lib/Net/Core/ABCSession.h', 'Lib/UI/Views/ABCSession.h'], { texts });
      expect(angled(repo, session)).toEqual(guess(whole('Lib/Net/Core/ABCSession.h')));
      expect(angled(repo, 'ABC-UI/ABCSession.h')).toEqual(guess(whole('Lib/UI/Views/ABCSession.h')));
      expect(angled(repo, 'ABC_UI/ABCSession.h')).toEqual(guess(whole('Lib/UI/Views/ABCSession.h')));
    });

    it('is a folder with a header of its own name', () => {
      const repo = repoOf([from, 'Vendor/ABCNet/ABCNet.h', 'Vendor/ABCNet/Core/ABCSession.h', 'Other/ABCSession.h']);
      expect(angled(repo, session)).toEqual(guess(whole('Vendor/ABCNet/Core/ABCSession.h')));
      const included = repoOf([from, 'Lib/include/ABCNet/ABCNet.h', 'Lib/include/ABCNet/Core/ABCSession.h']);
      expect(angled(included, session)).toEqual(guess(whole('Lib/include/ABCNet/Core/ABCSession.h')));
    });

    it('is a built one that lies in the repository', () => {
      const headers = 'Vendor/ABCNet.xcframework/ios-arm64/ABCNet.framework/Headers';
      const repo = repoOf([from, `${headers}/ABCNet.h`, `${headers}/ABCSession.h`, `${headers}/ABCNet-Swift.h`]);
      expect(angled(repo, session)).toEqual(guess(whole(`${headers}/ABCSession.h`)));
      expect(imported(repo, 'ABCNet')).toEqual(guess(whole(`${headers}/ABCNet.h`)));
      for (const modules of [[], [swiftTarget('ABCNet', 'Sources')]]) {
        for (const include of [angled, quoted]) {
          expect(include({ ...repo, modules }, 'ABCNet/ABCNet-Swift.h')).toEqual(guess(whole(`${headers}/ABCNet-Swift.h`)));
        }
      }
      const twice = repoOf([from, 'Vendor/ABCNet.framework/Headers/ABCSession.h', 'Sources/ABCNet/Core/ABCSession.h', 'Sources/ABCNet/ABCNet.h']);
      expect(angled(twice, session)).toEqual(guess(whole('Sources/ABCNet/Core/ABCSession.h')));
    });

    it('is searched for the path below its name', () => {
      const repo = repoOf([from, 'Lib/Src/Core/ABCSession.h', 'Lib/ABCSession.h'], { modules: [swiftTarget('ABCNet', 'Lib')] });
      expect(angled(repo, 'ABCNet/Core/ABCSession.h')).toEqual(guess(whole('Lib/Src/Core/ABCSession.h')));
    });

    it('gives of several headers the one with the shortest path, then the first by the alphabet', () => {
      const paths = [from, 'Lib/Legacy/Old/ABCSession.h', 'Lib/Net/ABCSession.h'];
      const repo = repoOf(paths, { modules: [swiftTarget('ABCNet', 'Lib')], facts: { 'Lib/Mac/ABCSession.h': file('objc') } });
      expect(angled(repo, session)).toEqual(guess(whole('Lib/Mac/ABCSession.h')));
      expect(angled(repo, session, 'Lib/Mac/ABCSession.h')).toEqual(guess(whole('Lib/Net/ABCSession.h')));
    });

    it('is searched in all folders that are known for it, those of the Swift package first', () => {
      const repo = repoOf([from, 'Lib/Core/ABCSession.h', 'Umbrella/ABCNet.h', 'Umbrella/ABCSession.h'], {
        modules: [swiftTarget('ABCNet', 'Lib')],
        texts: { 'ABCNet.podspec': "s.source_files = 'Lib/Core/*.{h,m}', 'Umbrella/*.h'" },
      });
      expect(angled(repo, session)).toEqual(guess(whole('Lib/Core/ABCSession.h')));
      expect(angled(repo, 'ABCNet/ABCNet.h')).toEqual(guess(whole('Umbrella/ABCNet.h')));
    });

    it('is not named by a text without a path', () => {
      expect(angled(repoOf([from, 'Vendor/ABCNet/ABCNet.h']), 'ABCNet')).toEqual(external('ABCNet'));
    });

    it('that has no such header leaves the import open', () => {
      const repo = repoOf([from, 'Vendor/ABCNet/ABCNet.h']);
      expect(angled(repo, session)).toEqual(missing(session));
      expect(quoted(repo, session)).toEqual(missing(session));
    });

    it('is no pod whose sources are not here: such a podspec describes the code of others', () => {
      const texts = { 'Specs/Expecta.podspec': "Pod::Spec.new do |s|\n  s.source_files = 'Expecta/**/*.{h,m}'\nend\n" };
      const repo = repoOf([from, 'Specs/Helper.h'], { texts });
      expect(angled(repo, 'Expecta/Expecta.h')).toEqual(external('Expecta', 'Expecta/Expecta.h'));
      expect(imported(repo, 'Expecta')).toEqual(external('Expecta'));
    });

    it('is no other file beside the sources of its pod', () => {
      const texts = { 'Lib/ABCNet.podspec': "s.source_files = 'Classes'\ns.dependency 'ABCKit'\ns.version = '1.0'\n" };
      const repo = repoOf([from, 'Lib/ABCSession.h', 'Lib/Classes/Core/ABCSession.h', 'Lib/ABCKit/ABCCell.h'], { texts });
      expect(angled(repo, session)).toEqual(guess(whole('Lib/Classes/Core/ABCSession.h')));
      expect(angled(repo, 'ABCNet/ABCCell.h')).toEqual(missing('ABCNet/ABCCell.h'));
    });

    it.each([
      ['a file', "s.source_files = 'Umbrella.h'"],
      ['a folder', 's.source_files = "Classes"'],
      ['a folder with a slash', 's.source_files = "Classes/"'],
      ['files with one beginning', "s.source_files = 'Classes/ABC*.{h,m}'"],
      ['everything', "s.source_files = '**/*.{h,m}'"],
      ['one of a list over several lines', "s.source_files = [\n  'Gone/*.m',\n  'Classes/**/*.{h,m}'\n]\ns.requires_arc = true"],
      ['those of a part', "s.subspec 'Core' do |core|\n  core.source_files = 'Classes/*.h'\nend"],
      ['added to the ones before', "s.source_files = 'Gone/*.m'\ns.source_files += ['Classes/*.h']"],
      ['unknown, because nothing is said about them', "s.vendored_frameworks = 'ABCNet.framework'"],
      ['unknown, because they are computed', 's.source_files = sources'],
    ])('is a pod whose sources are %s', (_kind, text) => {
      const repo = repoOf([from, 'Lib/Umbrella.h', 'Lib/Classes/Session/ABCSession.h'], { texts: { 'Lib/ABCNet.podspec': text } });
      expect(angled(repo, session)).toEqual(guess(whole('Lib/Classes/Session/ABCSession.h')));
    });
  });

  describe('a name that a manifest declares and Apple has too', () => {
    const inPackage = (name: string, deps: string[] = [], of = 'P'): ModuleFact =>
      ({ ...swiftTarget(name, `${of}/${name}`), manifest: `${of}/Package.swift`, deps });
    const modules = [
      inPackage('Network'), inPackage('Mid', ['Network']), inPackage('Top', ['Mid']), inPackage('Free'),
      inPackage('Mid', [], 'Q'), inPackage('User', ['Mid'], 'Q'), inPackage('Taker', ['Network'], 'Q'),
    ];
    const users = ['P/Mid/a.m', 'P/Top/deep/a.m', 'P/Network/a.m'];
    const guessing = ['Q/Taker/a.m', from];
    const others = ['P/Free/a.m', 'Q/User/a.m'];
    const repo = repoOf([...users, ...guessing, ...others, 'P/Network/include/Network.h', 'P/Network/ui/View.h'], { modules });

    it('is the target of the Swift package for the targets that depend on it', () => {
      for (const asking of users) {
        expect(imported(repo, 'Network', asking)).toEqual(certain(target('Network')));
        expect(angled(repo, 'Network/Network.h', asking)).toEqual(guess(whole('P/Network/include/Network.h')));
        expect(quoted(repo, 'Network/View.h', asking)).toEqual(guess(whole('P/Network/ui/View.h')));
        expect(angled(repo, 'Network/Network-Swift.h', asking)).toEqual(guess(target('Network')));
      }
    });

    it('is a guess where another package or no manifest speaks of it', () => {
      for (const asking of guessing) {
        expect(imported(repo, 'Network', asking)).toEqual(guess(target('Network')));
        expect(angled(repo, 'Network/View.h', asking)).toEqual(guess(whole('P/Network/ui/View.h')));
      }
    });

    it('is the module of Apple for the other targets', () => {
      for (const asking of others) {
        expect(imported(repo, 'Network', asking)).toEqual(external('Network'));
        expect(angled(repo, 'Network/Network.h', asking)).toEqual(external('Network', 'Network/Network.h'));
        expect(quoted(repo, 'Network/View.h', asking)).toEqual(external('Network', 'Network/View.h'));
      }
    });

    it('is the pod whose sources are in the repository, which is a guess', () => {
      const pod = repoOf([from, 'Charts/Core/Bar.h'], { texts: { 'Charts.podspec': "s.source_files = 'Charts/**/*'" } });
      expect(angled(pod, 'Charts/Bar.h')).toEqual(guess(whole('Charts/Core/Bar.h')));
      expect(imported(pod, 'Charts')).toEqual(guess(folder('Charts')));
      const described = repoOf([from], { texts: { 'Specs/Charts.podspec': "s.source_files = 'Charts/**/*'" } });
      expect(imported(described, 'Charts')).toEqual(external('Charts'));
    });

    it('leads to Apple for a header that the repository does not have', () => {
      expect(angled(repo, 'Network/connection.h')).toEqual(external('Network', 'Network/connection.h'));
    });
  });

  describe('@import', () => {
    it('names a module of Apple first', () => {
      const repo = repoOf([from, 'Network/Network.h']);
      expect(imported(repo, 'CoreData')).toEqual(external('CoreData'));
      expect(imported(repo, 'os.log')).toEqual(external('os', 'os.log'));
      expect(imported(repo, 'Network')).toEqual(external('Network'));
    });

    it('leads to a target of a Swift package', () => {
      const repo = repoOf([from], { modules: [swiftTarget('Billing', 'Sources/Billing'), swiftTarget('my-tools', 'Sources/my-tools')] });
      expect(imported(repo, 'Billing')).toEqual(certain(target('Billing')));
      expect(imported(repo, 'my_tools')).toEqual(certain(target('my-tools')));
      expect(imported(repo, 'Billing.Private')).toEqual(certain(target('Billing')));
    });

    it('leads to the nearest of several targets with one name, which is a guess', () => {
      const modules = [swiftTarget('Kit', 'A/Kit'), swiftTarget('Kit+swiftpm+B/Kit', 'B/Kit'), swiftTarget('my-kit', 'C/a'), swiftTarget('my_kit', 'C/b')];
      const repo = repoOf(['B/App/main.m', 'C/a/main.m', 'C/b/main.m'], { modules });
      expect(imported(repo, 'Kit', 'B/App/main.m')).toEqual(guess(target('Kit')));
      expect(imported(repo, 'my_kit', 'C/b/main.m')).toEqual(guess(target('my_kit')));
      expect(imported(repo, 'my_kit', 'C/a/main.m')).toEqual(guess(target('my-kit')));
    });

    it('leads to the umbrella header that a module map names, or to the folder of the map', () => {
      const texts = {
        'Net/include/module.modulemap': 'module ABCNet {\n  umbrella header "ABCUmbrella.h"\n  export *\n}\n',
        'CSQLite/module.modulemap': 'module CSQLite [system] {\n  header "shim.h"\n  link "sqlite3"\n}\n',
      };
      const repo = repoOf([from, 'Net/include/ABCUmbrella.h', 'CSQLite/shim.h'], { texts });
      expect(imported(repo, 'ABCNet')).toEqual(certain(whole('Net/include/ABCUmbrella.h')));
      expect(imported(repo, 'CSQLite')).toEqual(certain(folder('CSQLite')));
    });

    it('asks the Swift packages before the module maps, and these before the names of folders', () => {
      const texts = { 'Net/module.modulemap': 'module ABCNet { header "a.h" }' };
      const paths = [from, 'Vendor/ABCNet/ABCNet.h'];
      expect(imported(repoOf(paths, { texts }), 'ABCNet')).toEqual(certain(folder('Net')));
      expect(imported(repoOf(paths, { texts, modules: [swiftTarget('ABCNet', 'Net')] }), 'ABCNet')).toEqual(certain(target('ABCNet')));
    });

    it('leads to an umbrella header that the build puts beside the module map, which is a guess', () => {
      const texts = { 'ABCNet/Support/module.modulemap': 'framework module ABCNet {\n  umbrella header "ABCNet.h"\n}\n' };
      const repo = repoOf([from, 'ABCNet/ABCNet.h', 'ABCNet/Core/Session.h'], { texts });
      expect(imported(repo, 'ABCNet')).toEqual(guess(whole('ABCNet/ABCNet.h')));
      expect(imported(repo, 'ABCNet.Session')).toEqual(guess(whole('ABCNet/Core/Session.h')));
      expect(imported(repoOf([from], { texts }), 'ABCNet')).toEqual(certain(folder('ABCNet/Support')));
    });

    it('reads of a module map the modules at its top', () => {
      const text = [
        '// module Commented { umbrella header "A.h" }', '/* module Hidden { } */', 'extern module Elsewhere "Else/module.modulemap"',
        'module Outer {', '  explicit module Inner { umbrella header "A.h" }', '  module * { export * }', '}', 'module "Quoted" { umbrella header "A.h" }',
        'module /* its name: */ Noted { umbrella header "A.h" }', 'module Folder { umbrella "Headers" export * }',
      ].join('\n');
      const repo = repoOf([from, 'Maps/A.h', 'Maps/export'], { texts: { 'Maps/module.modulemap': text } });
      expect(imported(repo, 'Outer')).toEqual(certain(folder('Maps')));
      expect(imported(repo, 'Quoted')).toEqual(certain(whole('Maps/A.h')));
      expect(imported(repo, 'Noted')).toEqual(certain(whole('Maps/A.h')));
      expect(imported(repo, 'Folder')).toEqual(certain(folder('Maps')));
      for (const name of ['Commented', 'Hidden', 'Elsewhere', 'Inner']) expect(imported(repo, name)).toEqual(external(name));
    });

    it('takes of several maps for one module the nearest, which is a guess', () => {
      const text = 'module ABCNet { header "a.h" }';
      const repo = repoOf(['mac/App/main.m'], { texts: { 'ios/module.modulemap': text, 'mac/module.modulemap': text } });
      expect(imported(repo, 'ABCNet', 'mac/App/main.m')).toEqual(guess(folder('mac')));
    });

    it('leads to the header of a framework of the repository, or to its folder', () => {
      const paths = [from, 'Vendor/ABCNet/ABCNet.h', 'Vendor/ABCNet/.h', 'Lib/Classes/Session.h'];
      const repo = repoOf(paths, { texts: { 'Lib/ABCKit.podspec': "s.source_files = 'Classes/*'" } });
      expect(imported(repo, 'ABCNet')).toEqual(guess(whole('Vendor/ABCNet/ABCNet.h')));
      expect(imported(repo, 'ABCKit')).toEqual(guess(folder('Lib/Classes')));
    });

    it('leads to an external module otherwise', () => {
      expect(imported(repoOf([from]), 'Sentry')).toEqual(external('Sentry'));
      expect(imported(repoOf([from]), 'Sentry.Private')).toEqual(external('Sentry', 'Sentry.Private'));
      expect(imported(repoOf([from], { modules: [module('Sentry', 'web/sentry', 'npm')] }), 'Sentry')).toEqual(external('Sentry'));
    });

    it('leads to the only header with the name of a submodule', () => {
      const repo = repoOf(
        [
          from, 'Net/ABCNet.h', 'Net/Core/Session.h', 'Net/Mac/View.h', 'Net/Phone/View.h', 'Vendor/ABCKit/ABCKit.h', 'Vendor/ABCKit/UI/Cell.h',
          'Else/Outside.h', 'CSQLite/shim.h', 'Else/shim.h',
        ],
        {
          texts: {
            'Net/module.modulemap': 'module ABCNet { umbrella header "ABCNet.h" module * { export * } }',
            'CSQLite/module.modulemap': 'module CSQLite { module shim { header "shim.h" } }',
          },
        },
      );
      expect(imported(repo, 'ABCNet.Session')).toEqual(guess(whole('Net/Core/Session.h')));
      expect(imported(repo, 'ABCNet.Core.Session')).toEqual(guess(whole('Net/Core/Session.h')));
      expect(imported(repo, 'ABCNet.View')).toEqual(certain(whole('Net/ABCNet.h')));
      expect(imported(repo, 'ABCNet.Gone')).toEqual(certain(whole('Net/ABCNet.h')));
      expect(imported(repo, 'ABCNet.Outside')).toEqual(certain(whole('Net/ABCNet.h')));
      expect(imported(repo, 'CSQLite.shim')).toEqual(guess(whole('CSQLite/shim.h')));
      expect(imported(repo, 'ABCKit.Cell')).toEqual(guess(whole('Vendor/ABCKit/UI/Cell.h')));
      const pod = repoOf([from, 'ABCKit/ABCKit.h', 'ABCKit/UI/Cell.h'], { texts: { 'ABCKit.podspec': "s.source_files = 'ABCKit/**/*.h'" } });
      expect(imported(pod, 'ABCKit.Cell')).toEqual(guess(whole('ABCKit/UI/Cell.h')));
      expect(imported(repo, 'ABCKit.Gone')).toEqual(guess(whole('Vendor/ABCKit/ABCKit.h')));
      expect(imported(repo, 'ABCKit.Outside')).toEqual(guess(whole('Vendor/ABCKit/ABCKit.h')));
    });
  });
});

describe('whatever comes', () => {
  const FORMS = [undefined, 'system', 'macro', 'module', 'constructor'];
  const asking = { c: 'src/a.c', cpp: 'src/a.cpp', objc: 'src/a.m', none: 'src/a.txt' };
  const texts = {
    'src/module.modulemap': 'module A { umbrella header "../../../x.h" }\nmodule B { umbrella header "/x.h" }\nmodule C { umbrella header "" }\nmodule',
    'maps/module.modulemap': `/* ${'{'.repeat(1000)} "`,
    'more/module.modulemap': `}}}} module {{{{ "\n" umbrella umbrella header module extern module module`,
    'empty/module.modulemap': '',
    'A.podspec': 's.source_files = \'',
    'lib/B.podspec': 's.source_files = "../../../**", "/etc/*", ""',
    '.podspec': 's.source_files',
  };
  const modules = [module('', '', 'swiftpm'), module('..', 'src', 'swiftpm'), module('A-B', 'src', 'swiftpm')];
  const repo = repoOf([...Object.values(asking), 'src/x.h', 'x.h', 'src/A/A.h', '.h', 'src/.h', 'src/src.h'], { texts, modules });

  const nasty = [
    '', ' ', '.', '..', '/', '//', '///x.h', './', '../', '../..', '../../../../x.h', 'x.h/', 'a//b.h', 'a/./b.h', '../src/x.h', '\\', '\\\\server\\x.h',
    'C:/x.h', 'C:', 'file:///x.h', '~/x.h', '.h', '.x', 'x.', ':', ':a', 'a:', 'a:b:c', '-Swift.h', '/-Swift.h', 'A/-Swift.h', '..-Swift.h', '<x.h>', '"x.h"', 'x\0.h', '\ud800', 'имя.h', '%2e%2e/x.h',
    'constructor', '__proto__', 'toString.h', 'hasOwnProperty/valueOf', 'A', 'A.', 'A..B', 'A.x', '.A', 'A/', 'A/A.h', 'A/../x.h', 'A_B/x.h', 'B.C.D', '*', '**/*.h', 'src', 'src/',
    'a/'.repeat(1000) + 'x.h', '../'.repeat(1000) + 'x.h', 'a.'.repeat(1000), 'x'.repeat(100_000), '-Swift.h'.repeat(10_000), '/'.repeat(100_000),
  ];

  it('gives one answer that the repository can hold, and never fails', () => {
    for (const from of [...Object.values(asking), 'not/in/the/repository.cpp', '']) {
      for (const form of FORMS) {
        for (const spec of nasty) {
          const { targets, bindings } = link(repo, from, spec, form);
          const shown = `${from} ${form} ${JSON.stringify(spec.slice(0, 40))}`;
          expect(targets, shown).toHaveLength(1);
          const [{ to, prov, detail }] = targets as [LinkedImport['targets'][number]];
          if (to.t === 'file') expect(repo.files.has(to.path), shown).toBe(true);
          if (to.t === 'dir') expect(repo.dirs.has(to.path), shown).toBe(true);
          if (to.t === 'none') expect(detail, shown).toBe(spec);
          if (to.t === 'module' && to.eco === undefined) expect(to.name, shown).not.toMatch(/^(\.{0,2}|[A-Za-z]:)$/);
          expect(bindings.map((binding) => [binding.local, binding.to]), shown).toEqual(prov === 'syntax' ? [] : [['*', to]]);
        }
      }
    }
  });

  it('reads a podspec and a module map of any length', () => {
    const texts = {
      'Lib/ABCNet.podspec': `s.source_files = ${','.repeat(10_000_000)} "Classes"`,
      'Map/module.modulemap': `/*${' /* '.repeat(300_000)}*/ ${'module A { module B { } }\n'.repeat(100_000)} module Last { }`,
    };
    const long = repoOf(['App/main.m', 'Lib/Classes/Core/ABCSession.h'], { texts });
    expect(link(long, 'App/main.m', 'ABCNet/ABCSession.h', 'system')).toEqual(guess(whole('Lib/Classes/Core/ABCSession.h')));
    expect(link(long, 'App/main.m', 'Last', 'module')).toEqual(certain(folder('Map')));
  });

  it('gives the same answer in whatever order files and modules come', () => {
    const paths = [
      'App/main.m', 'a/deep/log.h', 'b/log.h', 'b/c/log.h', 'Vendor/ABC/ABC.h', 'Old/ABC/ABC.h', 'Vendor/ABC/x/Cell.h', 'Vendor/ABC/y/Cell.h', 'Kit/a/View.h',
      'Kit/b/View.h', 'More/View.h', 'b/Built.framework/Headers/Log.h', 'a/Built.framework/Headers/Log.h',
    ];
    const swift = [
      ...[module('Kit', 'Kit', 'swiftpm'), module('Kit+swiftpm+More', 'More', 'swiftpm')], ...[module('my-kit', 'x', 'swiftpm'), module('my_kit', 'y', 'swiftpm')],
      ...[module('a-b', 'z', 'swiftpm'), module('a_b', 'z', 'swiftpm')],
    ];
    const maps = {
      'one/module.modulemap': 'module Map { header "a.h" }', 'two/module.modulemap': 'module Map { header "b.h" }',
      'p/Pod.podspec': '', 'q/Pod.podspec': '', 'p/Session.h': '', 'q/Session.h': '',
    };
    const asked: [string, string | undefined][] = [
      ['log.h', undefined], ['ABC/ABC.h', 'system'], ['ABC/Cell.h', 'system'], ['Kit/View.h', 'system'], ['Kit', 'module'], ['my_kit', 'module'], ['a_b', 'module'],
      ['Map', 'module'], ['Pod', 'module'], ['Pod/Session.h', 'system'], ['ABC', 'module'], ['ABC.Cell', 'module'], ['Kit-Swift.h', undefined], ['Built/Log.h', 'system'],
    ];
    const answers = orders.map((order) => {
      const all = repoOf(paths, { texts: maps });
      const mixed: RepoView = { ...all, files: new Map(order([...all.files])), dirs: new Set(order([...all.dirs])), modules: order(swift) };
      return asked.map(([spec, form]) => link(mixed, 'App/main.m', spec, form));
    });
    for (const other of answers.slice(1)) expect(other).toEqual(answers[0]);
  });
});
