CREATE TABLE `merchant_ai_classifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`normalized_merchant` text NOT NULL,
	`tx_type` text NOT NULL,
	`category` text,
	`sub_category` text,
	`status` text NOT NULL,
	`confidence` real,
	`probabilities_json` text,
	`is_opaque` integer DEFAULT false NOT NULL,
	`model` text NOT NULL,
	`prompt_version` text NOT NULL,
	`classified_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `merchant_ai_classifications_merchant_type_idx` ON `merchant_ai_classifications` (`normalized_merchant`,`tx_type`);--> statement-breakpoint
CREATE INDEX `merchant_ai_classifications_status_idx` ON `merchant_ai_classifications` (`status`);--> statement-breakpoint
CREATE TABLE `merchant_category_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`match_type` text NOT NULL,
	`pattern` text NOT NULL,
	`tx_type` text DEFAULT 'any' NOT NULL,
	`category` text NOT NULL,
	`sub_category` text NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`source` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `merchant_category_rules_enabled_priority_idx` ON `merchant_category_rules` (`enabled`,`priority`);--> statement-breakpoint
CREATE INDEX `merchant_category_rules_match_type_pattern_idx` ON `merchant_category_rules` (`match_type`,`pattern`);--> statement-breakpoint
CREATE TABLE `transaction_category_overrides` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mf_id` text NOT NULL,
	`category` text NOT NULL,
	`sub_category` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transaction_category_overrides_mf_id_unique` ON `transaction_category_overrides` (`mf_id`);