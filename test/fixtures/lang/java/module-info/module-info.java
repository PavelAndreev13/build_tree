import com.acme.orders.spi.PriceSource;

/** Orders: public API and storage. */
@Deprecated(since = "3.0")
open module com.acme.orders {
  requires java.sql;
  requires transitive com.acme.money;
  requires static lombok;
  requires static transitive org.jspecify;

  exports com.acme.orders.api;
  exports com.acme.orders.internal to com.acme.billing, com.acme.reports;

  uses PriceSource;
  provides PriceSource with com.acme.orders.storage.CachedPrices;
}
