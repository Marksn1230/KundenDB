ALTER TABLE integration_settings ADD COLUMN telegram_monthly_day TEXT
  CHECK (telegram_monthly_day IN ('1', '15', 'last'));
