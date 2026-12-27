<!doctype html>
<?php
/** @var list<Order> $orders */
use App\View\Page;

require_once 'layout.php';
$title = 'Orders';
?>
<html>
<body data-code="function fake() {}">
<h1><?= $title ?></h1>
<?php if (!function_exists('price')): ?>
<?php
    /** Formats an amount in cents. */
    function price(int $cents): string
    {
        return number_format($cents / 100, 2);
    }
endif;
?>
<?php function row(Order $order): void { ?>
  <tr>
    <td><?= $order->id ?></td>
    <td><?= price($order->total) ?></td>
  </tr>
<?php } ?>
<table>
<?php foreach ($orders as $order): ?>
  <?php row($order) ?>
<?php endforeach ?>
</table>
<?php include 'footer.php' ?>
<script>
  class Table { sort() {} }
</script>
<?php final class OrdersPage extends Page { const TITLE = 'Orders'; } ?>
</body>
</html>
