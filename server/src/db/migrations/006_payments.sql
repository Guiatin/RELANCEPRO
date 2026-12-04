CREATE TABLE IF NOT EXISTS `payments` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `company_id` BIGINT UNSIGNED NOT NULL,
  `invoice_id` BIGINT UNSIGNED NOT NULL,
  `amount` BIGINT UNSIGNED NOT NULL,
  `method` ENUM('cash','mobile_money','bank_transfer','cheque','card','other') NOT NULL,
  `reference` VARCHAR(100) NULL,
  `paid_at` DATETIME NOT NULL,
  `notes` TEXT NULL,
  `status` ENUM('recorded','voided') NOT NULL DEFAULT 'recorded',
  `voided_at` DATETIME NULL,
  `voided_by` BIGINT UNSIGNED NULL,
  `void_reason` VARCHAR(255) NULL,
  `recorded_by` BIGINT UNSIGNED NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_payments_invoice_status` (`invoice_id`, `status`),
  KEY `idx_payments_company_paid_at` (`company_id`, `paid_at`),
  KEY `idx_payments_company_status` (`company_id`, `status`),
  CONSTRAINT `fk_payments_company`
    FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_payments_invoice`
    FOREIGN KEY (`company_id`, `invoice_id`) REFERENCES `invoices` (`company_id`, `id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_payments_recorded_by`
    FOREIGN KEY (`company_id`, `recorded_by`) REFERENCES `users` (`company_id`, `id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT `fk_payments_voided_by`
    FOREIGN KEY (`company_id`, `voided_by`) REFERENCES `users` (`company_id`, `id`)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
