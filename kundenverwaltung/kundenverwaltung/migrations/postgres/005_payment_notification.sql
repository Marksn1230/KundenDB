-- Keep the payment-time snapshot only until it is claimed for delivery.
ALTER TABLE deliveries ADD COLUMN payment_message TEXT;
