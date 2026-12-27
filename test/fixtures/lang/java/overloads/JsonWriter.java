package com.acme.json;

import java.io.IOException;
import java.io.Writer;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import javax.annotation.Nonnull;
import javax.annotation.Nullable;

/** Writes JSON text piece by piece. */
public abstract class JsonWriter {
  protected final Writer out;

  protected JsonWriter(@Nonnull Writer out) {
    this.out = out;
  }

  JsonWriter() {
    this(Writer.nullWriter());
  }

  /** Opens an array or an object. */
  protected abstract JsonWriter open(char bracket);

  protected abstract JsonWriter open(String name, char bracket);

  /** Writes one number. */
  public JsonWriter value(long number) throws IOException {
    out.write(Long.toString(number));
    return this;
  }

  public JsonWriter value(@Nullable CharSequence text) throws IOException {
    out.write(text == null ? "null" : '"' + text.toString() + '"');
    return this;
  }

  public abstract JsonWriter value(double number);

  public <T> JsonWriter value(
      List<? extends T> items, /* one item to text */ Function<? super T, String> format) {
    items.forEach(item -> format.apply(item));
    return this;
  }

  public static <K extends Comparable<K>, V> void writeAll(
      @Nonnull JsonWriter target,
      @Nonnull Map<? super K, ? extends List<? extends V>> entries,
      @Nonnull Function<? super K, ? extends CharSequence> keyFormat, // how keys look
      @Nonnull Function<? super V, ? extends CharSequence> valueFormat,
      boolean skipNulls)
      throws IOException {
    target.open('{');
  }

  static void writeAll(JsonWriter target, int... numbers) throws IOException {
    for (int number : numbers) target.value(number);
  }

  /** Nested types have overloads of their own. */
  static final class Escape {
    static String of(char symbol) { return "\\" + symbol; }
    static String of(String text) { return text.replace("\"", "\\\""); }
    static int length(String text)[] { return new int[] {text.length()}; }
  }
}
