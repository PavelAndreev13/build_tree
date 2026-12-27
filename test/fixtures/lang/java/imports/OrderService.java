package com.acme.orders;

import com.acme.money.Money;
import com.acme.orders.model.*;
import com.acme.orders.model.Order.Status;
import com.acme.orders.model.Order.*;

// helpers
import static com.acme.money.Currencies.EUR;
import static com.acme.util.Checks.*;
import static com.acme.orders.model.Order.Line; // a nested type
import static java.util.Map.Entry.comparingByKey;

import java.util.List; import java.util.Map;
import java.util.concurrent.atomic.*;

public class OrderService {
  private final java.time.Clock clock = java.time.Clock.systemUTC();

  Money total(List<Line> lines) {
    return new com.acme.money.Sum(EUR).of(lines);
  }
}
