import java.nio.file.Files;
import java.nio.file.Path;

/// Printed before every name.
String greeting = "Hello";

static final int LIMIT = 3;

record Person(String name) {}

/** Prints a greeting for every name in a file. */
void main(String[] args) throws java.io.IOException {
  record Row(int number, String text) {}
  var lines = Files.readAllLines(Path.of(args[0]));
  for (int i = 0; i < Math.min(LIMIT, lines.size()); i++) {
    var row = new Row(i, lines.get(i));
    IO.println(greet(new Person(row.text())));
  }
}

String greet(Person person) {
  return greet(person.name());
}

String greet(String name) {
  return greeting + ", " + name;
}
