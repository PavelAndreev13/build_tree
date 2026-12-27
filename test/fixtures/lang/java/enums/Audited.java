package com.acme.audit;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.util.function.IntUnaryOperator;

/** Marks a method whose calls go to the audit log. */
@Documented
@Retention(RetentionPolicy.RUNTIME)
@Target({ElementType.METHOD, ElementType.TYPE})
public @interface Audited {

  /** Key in the log. */
  String value();

  Level level() default Level.INFO;

  String[] tags() default {};

  @Deprecated int limit() default LIMIT;

  int LIMIT = 100;

  /** Severity of a record. */
  enum Level implements IntUnaryOperator {
    DEBUG, // never stored
    INFO(10),
    /** Written once per request. */
    @Deprecated
    NOTICE(
        15),
    ERROR(30) {
      private int shift = 1;

      @Override
      public int applyAsInt(int offset) {
        return super.applyAsInt(offset) + shift;
      }
    }, FATAL(50);

    /** Position in the sort order. */
    private final int weight;

    Level() {
      this(0);
    }

    Level(int weight) {
      this.weight = weight;
    }

    @Override
    public int applyAsInt(int offset) {
      return weight + offset;
    }
  }

  /** Where the records go. */
  enum Sink { FILE, DATABASE }

  @interface Group {
    Audited[] value();
  }
}
