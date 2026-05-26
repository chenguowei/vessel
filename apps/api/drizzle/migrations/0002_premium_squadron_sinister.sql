CREATE TABLE `app_api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`name` text NOT NULL,
	`hashed_key` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()),
	`revoked_at` integer,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_api_keys_hash_uq` ON `app_api_keys` (`hashed_key`);--> statement-breakpoint
CREATE INDEX `app_api_keys_app_idx` ON `app_api_keys` (`app_id`);