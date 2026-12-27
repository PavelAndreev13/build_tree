# Грамматики

Инструмент разбирает исходный текст по грамматикам tree-sitter. Здесь лежат эти грамматики, по одному файлу `.wasm` на язык, и тексты их лицензий в папке `licenses/`.

**Файлов `.wasm` в git нет.** Вместе они занимают около 31 МБ, и каждый берётся готовым из пакета npm. После клонирования выполните в корне проекта:

```sh
npm install
npm run grammars
```

Вторая команда копирует сюда грамматики и лицензии из `node_modules`; сеть ей не нужна. Из какого пакета взят каждый файл и какая у него контрольная сумма, записано в `grammars.lock.json`. Если установлены другие версии пакетов, команда ничего не копирует и называет различия. Проверить то, что уже лежит в папке, можно командой `npm run grammars -- --check`.

| Язык | Пакет и версия | Лицензия | Текст лицензии |
| --- | --- | --- | --- |
| TypeScript | tree-sitter-typescript 0.23.2 | MIT | [licenses/typescript.txt](licenses/typescript.txt) |
| TSX | tree-sitter-typescript 0.23.2 | MIT | [licenses/tsx.txt](licenses/tsx.txt) |
| JavaScript | tree-sitter-javascript 0.25.0 | MIT | [licenses/javascript.txt](licenses/javascript.txt) |
| Python | tree-sitter-python 0.25.0 | MIT | [licenses/python.txt](licenses/python.txt) |
| Go | tree-sitter-go 0.25.0 | MIT | [licenses/go.txt](licenses/go.txt) |
| Java | tree-sitter-java 0.23.5 | MIT | [licenses/java.txt](licenses/java.txt) |
| Kotlin | @tree-sitter-grammars/tree-sitter-kotlin 1.1.0 | MIT | [licenses/kotlin.txt](licenses/kotlin.txt) |
| Rust | tree-sitter-rust 0.24.0 | MIT | [licenses/rust.txt](licenses/rust.txt) |
| C | tree-sitter-c 0.24.1 | MIT | [licenses/c.txt](licenses/c.txt) |
| C++ | tree-sitter-cpp 0.23.4 | MIT | [licenses/cpp.txt](licenses/cpp.txt) |
| C# | tree-sitter-c-sharp 0.25.0 | MIT | [licenses/c_sharp.txt](licenses/c_sharp.txt) |
| Ruby | tree-sitter-ruby 0.23.1 | MIT | [licenses/ruby.txt](licenses/ruby.txt) |
| PHP | tree-sitter-php 0.24.2 | MIT | [licenses/php.txt](licenses/php.txt) |
| Swift | @lumis-sh/wasm-swift 0.26.7 | MIT | [licenses/swift.txt](licenses/swift.txt), [licenses/swift-upstream.txt](licenses/swift-upstream.txt) |
| Objective-C | tree-sitter-objc 3.0.2 | MIT | [licenses/objc.txt](licenses/objc.txt) |

**Почему у Swift два текста.** Пакет `@lumis-sh/wasm-swift` только упаковывает чужой парсер. Файл `swift.txt` — лицензия упаковки, `swift-upstream.txt` — лицензия самого парсера, проекта [alex-pinkus/tree-sitter-swift](https://github.com/alex-pinkus/tree-sitter-swift). В пакете второго текста нет, поэтому он хранится в git: `npm run grammars` проверяет, что файл на месте и не изменился, но сам его не записывает.

**Грамматики на основе других.** Грамматики C++ и Objective-C расширяют грамматику C, а TypeScript и TSX — грамматику JavaScript. Лицензии основ — это те же `c.txt` и `javascript.txt`.
