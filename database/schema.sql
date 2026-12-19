-- ============================================================================
-- ProctorExam — MySQL schema (MySQL 8.0 or newer)
-- GENERATED from server/src/db/mysqlSchema.js by `npm run db:schema`. Do not edit by hand.
--
-- You normally do NOT need to run this file yourself: `npm run db:init` creates the
-- database and tables, and the server creates any missing tables on startup.
-- To run it manually (MySQL Workbench → File → Open SQL Script → Execute, or
-- `mysql -u root -p < database/schema.sql`), change the database name below if needed.
-- Running it again is safe: nothing is dropped and existing data is kept.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `proctorexam` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
USE `proctorexam`;

-- Applied data migrations (each runs once, in a transaction).
CREATE TABLE IF NOT EXISTS `schema_migrations` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `description` VARCHAR(255) NULL,
  `applied_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_schema_migrations_seq` (`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Applied data migrations (each runs once, in a transaction).';

-- Academic departments (managed by administrators; deactivated, never deleted, once in use).
CREATE TABLE IF NOT EXISTS `departments` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `code` VARCHAR(20) NOT NULL COMMENT 'short code, e.g. CSE',
  `name` VARCHAR(120) NOT NULL,
  `active` TINYINT(1) NULL,
  `sort_order` INT NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_departments_seq` (`seq`),
  UNIQUE KEY `uq_departments_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Academic departments (managed by administrators; deactivated, never deleted, once in use).';

-- Sections (classes) within a department, e.g. A, B, C.
CREATE TABLE IF NOT EXISTS `sections` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `department_id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(20) NOT NULL,
  `active` TINYINT(1) NULL,
  `sort_order` INT NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sections_seq` (`seq`),
  UNIQUE KEY `uq_sections_department_id_name` (`department_id`, `name`),
  CONSTRAINT `fk_sections_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Sections (classes) within a department, e.g. A, B, C.';

-- Academic batches (admission year to graduation year), e.g. 2023-2027.
CREATE TABLE IF NOT EXISTS `batches` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `label` VARCHAR(20) NOT NULL,
  `start_year` INT NULL,
  `end_year` INT NULL,
  `active` TINYINT(1) NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_batches_seq` (`seq`),
  UNIQUE KEY `uq_batches_label` (`label`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Academic batches (admission year to graduation year), e.g. 2023-2027.';

-- Sub-departments / specializations within a department (managed by management; deactivated, never deleted).
CREATE TABLE IF NOT EXISTS `specializations` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `department_id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `name_key` VARCHAR(160) NOT NULL COMMENT 'normalised name for duplicate checks',
  `active` TINYINT(1) NULL,
  `sort_order` INT NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_specializations_seq` (`seq`),
  UNIQUE KEY `uq_specializations_department_id_name_key` (`department_id`, `name_key`),
  CONSTRAINT `fk_specializations_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Sub-departments / specializations within a department (managed by management; deactivated, never deleted).';

-- Subject catalogue per department (optionally within a specialization). Deactivated, never deleted, once in use.
CREATE TABLE IF NOT EXISTS `subjects` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `department_id` VARCHAR(64) NOT NULL,
  `specialization_id` VARCHAR(64) NULL COMMENT 'NULL = department core subject',
  `code` VARCHAR(24) NOT NULL COMMENT 'unique subject code, e.g. CSE-04',
  `name` VARCHAR(160) NOT NULL,
  `name_key` VARCHAR(160) NOT NULL COMMENT 'normalised name: one subject name per department',
  `description` VARCHAR(500) NULL,
  `active` TINYINT(1) NULL,
  `created_by` VARCHAR(200) NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_subjects_seq` (`seq`),
  UNIQUE KEY `uq_subjects_code` (`code`),
  UNIQUE KEY `uq_subjects_department_id_name_key` (`department_id`, `name_key`),
  KEY `ix_subjects_department_id_active` (`department_id`, `active`),
  KEY `ix_subjects_specialization_id` (`specialization_id`),
  CONSTRAINT `fk_subjects_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_subjects_specialization_id` FOREIGN KEY (`specialization_id`) REFERENCES `specializations` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Subject catalogue per department (optionally within a specialization). Deactivated, never deleted, once in use.';

-- Students and faculty/administrators. Passwords are bcrypt hashes; mobile numbers are AES-256-GCM encrypted.
CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `name` VARCHAR(200) NOT NULL,
  `username` VARCHAR(254) NOT NULL,
  `username_key` VARCHAR(254) NULL COMMENT 'lower-case username used for login lookups',
  `email` VARCHAR(254) NULL COMMENT 'stored lower-case',
  `student_code` VARCHAR(32) NULL COMMENT 'institution student ID as entered (students only)',
  `student_code_key` VARCHAR(32) NULL COMMENT 'upper-case student ID used for login lookups',
  `role` ENUM('student','admin','management') NOT NULL COMMENT 'student | admin (faculty) | management (institution authority)',
  `status` VARCHAR(16) NULL COMMENT 'active | pending | rejected | disabled (NULL = active, older accounts)',
  `password_hash` VARCHAR(100) NOT NULL,
  `mobile_enc` VARCHAR(255) NULL COMMENT 'encrypted mobile number (v1:iv:tag:data)',
  `mobile_last4` VARCHAR(4) NULL,
  `mobile_country` VARCHAR(2) NULL,
  `mobile_calling_code` VARCHAR(8) NULL,
  `registered_via` VARCHAR(32) NULL,
  `status_history` JSON NULL,
  `approved_at` DATETIME(3) NULL,
  `approved_by` VARCHAR(200) NULL,
  `approved_by_id` VARCHAR(64) NULL,
  `created_at` DATETIME(3) NULL,
  `department_id` VARCHAR(64) NULL COMMENT 'students: current department; faculty: home department',
  `section_id` VARCHAR(64) NULL COMMENT 'students: current section',
  `batch_id` VARCHAR(64) NULL COMMENT 'students: academic batch',
  `profile_completed_at` DATETIME(3) NULL COMMENT 'when the student completed the academic profile',
  `academic_history` JSON NULL COMMENT 'previous department/section/batch values with change dates',
  `access_scope` VARCHAR(16) NULL COMMENT 'faculty: all = every department; assigned = only assigned departments/sections',
  `updated_at` DATETIME(3) NULL,
  `employee_id` VARCHAR(32) NULL COMMENT 'faculty/management employee ID as entered',
  `employee_id_key` VARCHAR(32) NULL COMMENT 'upper-case employee ID (unique)',
  `designation` VARCHAR(120) NULL,
  `branch` VARCHAR(120) NULL COMMENT 'students: branch / specialisation',
  `year_of_study` INT NULL,
  `semester` INT NULL,
  `notification_prefs` JSON NULL,
  `theme` VARCHAR(10) NULL COMMENT 'light | dark | system',
  `password_changed_at` DATETIME(3) NULL,
  `last_login_at` DATETIME(3) NULL,
  `demo` TINYINT(1) NULL COMMENT 'demo account (development/demonstration only; refused in production)',
  `specialization_id` VARCHAR(64) NULL COMMENT 'faculty: sub-department / specialization (set by management)',
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_seq` (`seq`),
  UNIQUE KEY `uq_users_username_key` (`username_key`),
  UNIQUE KEY `uq_users_email` (`email`),
  UNIQUE KEY `uq_users_student_code_key` (`student_code_key`),
  UNIQUE KEY `uq_users_employee_id_key` (`employee_id_key`),
  KEY `ix_users_role_status` (`role`, `status`),
  KEY `ix_users_department_id_section_id_batch_id` (`department_id`, `section_id`, `batch_id`),
  CONSTRAINT `fk_users_approved_by_id` FOREIGN KEY (`approved_by_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_users_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_users_section_id` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_users_batch_id` FOREIGN KEY (`batch_id`) REFERENCES `batches` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_users_specialization_id` FOREIGN KEY (`specialization_id`) REFERENCES `specializations` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Students and faculty/administrators. Passwords are bcrypt hashes; mobile numbers are AES-256-GCM encrypted.';

-- Voluntary faculty face enrolment for recognising authorized faculty in exam cameras. Descriptors and thumbnail are AES-256-GCM encrypted.
CREATE TABLE IF NOT EXISTS `face_enrollments` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `descriptors` MEDIUMTEXT NULL,
  `thumbnail` MEDIUMTEXT NULL,
  `sample_count` INT NULL,
  `source` VARCHAR(20) NULL,
  `quality` JSON NULL,
  `consent_at` DATETIME(3) NULL,
  `consent_version` VARCHAR(40) NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `reviewed_by` VARCHAR(200) NULL,
  `reviewed_by_id` VARCHAR(64) NULL,
  `reviewed_at` DATETIME(3) NULL,
  `review_note` VARCHAR(500) NULL,
  `self_approved` TINYINT(1) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_face_enrollments_seq` (`seq`),
  UNIQUE KEY `uq_face_enrollments_user_id` (`user_id`),
  KEY `ix_face_enrollments_status` (`status`),
  CONSTRAINT `fk_face_enrollments_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Voluntary faculty face enrolment for recognising authorized faculty in exam cameras. Descriptors and thumbnail are AES-256-GCM encrypted.';

-- Student face registration (explicit consent, live webcam only) for identity verification in exams. One per account and per registration number. Descriptors and thumbnail are AES-256-GCM encrypted and never returned by any API.
CREATE TABLE IF NOT EXISTS `student_face_enrollments` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `registration_number` VARCHAR(40) NOT NULL COMMENT 'the student''s registration (roll) number at enrolment',
  `status` VARCHAR(24) NOT NULL,
  `descriptors` MEDIUMTEXT NULL,
  `thumbnail` MEDIUMTEXT NULL,
  `sample_count` INT NULL,
  `source` VARCHAR(20) NULL,
  `quality` JSON NULL,
  `model` VARCHAR(40) NULL,
  `consent_at` DATETIME(3) NULL,
  `consent_version` VARCHAR(40) NULL,
  `enrollment_number` INT NULL COMMENT '1 for the first enrolment, +1 after each approved deletion and re-enrolment',
  `deletion_requested_at` DATETIME(3) NULL,
  `deletion_reason` VARCHAR(500) NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_student_face_enrollments_seq` (`seq`),
  UNIQUE KEY `uq_student_face_enrollments_user_id` (`user_id`),
  UNIQUE KEY `uq_student_face_enrollments_registration_number` (`registration_number`),
  KEY `ix_student_face_enrollments_status` (`status`),
  CONSTRAINT `fk_student_face_enrollments_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Student face registration (explicit consent, live webcam only) for identity verification in exams. One per account and per registration number. Descriptors and thumbnail are AES-256-GCM encrypted and never returned by any API.';

-- Departments/sections a faculty member with "assigned" access may see (section NULL = all sections of the department).
CREATE TABLE IF NOT EXISTS `faculty_assignments` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `faculty_id` VARCHAR(64) NOT NULL,
  `department_id` VARCHAR(64) NOT NULL,
  `section_id` VARCHAR(64) NULL,
  `assigned_by` VARCHAR(200) NULL,
  `assigned_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_faculty_assignments_seq` (`seq`),
  KEY `ix_faculty_assignments_faculty_id` (`faculty_id`),
  KEY `ix_faculty_assignments_department_id_section_id` (`department_id`, `section_id`),
  CONSTRAINT `fk_faculty_assignments_faculty_id` FOREIGN KEY (`faculty_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_faculty_assignments_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_faculty_assignments_section_id` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Departments/sections a faculty member with "assigned" access may see (section NULL = all sections of the department).';

-- Subjects a faculty member is authorized to teach and examine (assigned by management only). One row per faculty and subject.
CREATE TABLE IF NOT EXISTS `faculty_subjects` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `faculty_id` VARCHAR(64) NOT NULL,
  `subject_id` VARCHAR(64) NOT NULL,
  `assigned_by_id` VARCHAR(64) NULL,
  `assigned_by_name` VARCHAR(200) NULL,
  `assigned_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_faculty_subjects_seq` (`seq`),
  UNIQUE KEY `uq_faculty_subjects_faculty_id_subject_id` (`faculty_id`, `subject_id`),
  KEY `ix_faculty_subjects_subject_id` (`subject_id`),
  CONSTRAINT `fk_faculty_subjects_faculty_id` FOREIGN KEY (`faculty_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_faculty_subjects_subject_id` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_faculty_subjects_assigned_by_id` FOREIGN KEY (`assigned_by_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Subjects a faculty member is authorized to teach and examine (assigned by management only). One row per faculty and subject.';

-- Server-side login sessions (a JWT is valid only while its session row exists).
CREATE TABLE IF NOT EXISTS `sessions` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `created_at` DATETIME(3) NULL,
  `expires_at` DATETIME(3) NULL,
  `ip` VARCHAR(64) NULL,
  `user_agent` VARCHAR(255) NULL,
  `last_seen_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sessions_seq` (`seq`),
  KEY `ix_sessions_user_id` (`user_id`),
  CONSTRAINT `fk_sessions_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Server-side login sessions (a JWT is valid only while its session row exists).';

-- Profile photographs (small JPEG data URLs, max ~200 KB), one per user.
CREATE TABLE IF NOT EXISTS `profile_photos` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `data` MEDIUMTEXT NOT NULL,
  `updated_at` DATETIME(3) NULL,
  `face_ref` TEXT NULL COMMENT 'hall ticket: AES-256-GCM encrypted face descriptor computed ON THE SERVER from this photo (never returned)',
  `face_ref_for` VARCHAR(40) NULL COMMENT 'updatedAt of the photo the descriptor was computed from (recomputed when the photo changes)',
  `face_ref_status` VARCHAR(20) NULL COMMENT 'ok | no_face | multiple_faces | unclear | unsupported',
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_profile_photos_seq` (`seq`),
  UNIQUE KEY `uq_profile_photos_user_id` (`user_id`),
  CONSTRAINT `fk_profile_photos_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Profile photographs (small JPEG data URLs, max ~200 KB), one per user.';

-- Who did what to which record (management/faculty/account actions). Never edited.
CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `actor_id` VARCHAR(64) NULL,
  `actor_name` VARCHAR(200) NULL,
  `actor_role` VARCHAR(16) NULL,
  `action` VARCHAR(60) NOT NULL,
  `target_type` VARCHAR(30) NULL,
  `target_id` VARCHAR(64) NULL,
  `target_name` VARCHAR(200) NULL,
  `details` JSON NULL,
  `ip` VARCHAR(64) NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_audit_logs_seq` (`seq`),
  KEY `ix_audit_logs_created_at` (`created_at`),
  KEY `ix_audit_logs_target_id` (`target_id`),
  KEY `ix_audit_logs_actor_id` (`actor_id`),
  KEY `ix_audit_logs_action` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Who did what to which record (management/faculty/account actions). Never edited.';

-- Sign-in history: successful and failed attempts (failed ones only when the account exists).
CREATE TABLE IF NOT EXISTS `login_events` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NULL,
  `success` TINYINT(1) NULL,
  `reason` VARCHAR(40) NULL,
  `ip` VARCHAR(64) NULL,
  `user_agent` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_login_events_seq` (`seq`),
  KEY `ix_login_events_user_id_created_at` (`user_id`, `created_at`),
  KEY `ix_login_events_created_at` (`created_at`),
  CONSTRAINT `fk_login_events_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Sign-in history: successful and failed attempts (failed ones only when the account exists).';

-- Single-use password reset tokens (only a SHA-256 hash of the token is stored).
CREATE TABLE IF NOT EXISTS `password_resets` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `token_hash` VARCHAR(64) NOT NULL,
  `expires_at` DATETIME(3) NULL,
  `used_at` DATETIME(3) NULL,
  `ip` VARCHAR(64) NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_password_resets_seq` (`seq`),
  UNIQUE KEY `uq_password_resets_token_hash` (`token_hash`),
  KEY `ix_password_resets_user_id` (`user_id`),
  CONSTRAINT `fk_password_resets_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Single-use password reset tokens (only a SHA-256 hash of the token is stored).';

-- In-app notifications (bell menu).
CREATE TABLE IF NOT EXISTS `notifications` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `type` VARCHAR(40) NULL,
  `title` VARCHAR(200) NULL,
  `body` TEXT NULL,
  `link` VARCHAR(255) NULL,
  `read_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_notifications_seq` (`seq`),
  KEY `ix_notifications_user_id_created_at` (`user_id`, `created_at`),
  CONSTRAINT `fk_notifications_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='In-app notifications (bell menu).';

-- Outgoing transactional email queue (approval, password reset, security alerts, announcements).
CREATE TABLE IF NOT EXISTS `email_messages` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NULL,
  `kind` VARCHAR(40) NULL,
  `to_email` VARCHAR(254) NULL,
  `subject` VARCHAR(255) NULL,
  `text` MEDIUMTEXT NULL,
  `html` MEDIUMTEXT NULL,
  `status` VARCHAR(16) NULL COMMENT 'pending | sent | failed',
  `attempts` INT NULL,
  `last_error` VARCHAR(500) NULL,
  `next_attempt_at` DATETIME(3) NULL,
  `sent_at` DATETIME(3) NULL,
  `message_id` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_email_messages_seq` (`seq`),
  KEY `ix_email_messages_status_next_attempt_at` (`status`, `next_attempt_at`),
  KEY `ix_email_messages_user_id` (`user_id`),
  CONSTRAINT `fk_email_messages_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Outgoing transactional email queue (approval, password reset, security alerts, announcements).';

-- Management announcements.
CREATE TABLE IF NOT EXISTS `announcements` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `title` VARCHAR(200) NOT NULL,
  `body` TEXT NULL,
  `audience` VARCHAR(20) NULL COMMENT 'all | students | faculty',
  `created_by_id` VARCHAR(64) NULL,
  `created_by_name` VARCHAR(200) NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_announcements_seq` (`seq`),
  KEY `ix_announcements_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Management announcements.';

-- Requests from users to management (e.g. account deactivation).
CREATE TABLE IF NOT EXISTS `account_requests` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `type` VARCHAR(30) NULL,
  `reason` TEXT NULL,
  `status` VARCHAR(16) NULL COMMENT 'open | approved | declined',
  `created_at` DATETIME(3) NULL,
  `resolved_by_id` VARCHAR(64) NULL,
  `resolved_by_name` VARCHAR(200) NULL,
  `resolved_at` DATETIME(3) NULL,
  `note` VARCHAR(500) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_account_requests_seq` (`seq`),
  KEY `ix_account_requests_status` (`status`),
  KEY `ix_account_requests_user_id` (`user_id`),
  CONSTRAINT `fk_account_requests_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Requests from users to management (e.g. account deactivation).';

-- Examinations and their settings.
CREATE TABLE IF NOT EXISTS `exams` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `title` VARCHAR(200) NOT NULL,
  `subject` VARCHAR(120) NULL,
  `description` TEXT NULL,
  `instructions` TEXT NULL,
  `duration` INT NULL COMMENT 'minutes',
  `pass_percentage` DOUBLE NULL,
  `max_attempts` INT NULL,
  `require_media` TINYINT(1) NULL,
  `status` VARCHAR(16) NULL COMMENT 'draft | published',
  `scheduled_at` DATETIME(3) NULL,
  `ai_assistance` VARCHAR(16) NULL COMMENT 'disabled | concepts',
  `ai_code_feedback` TINYINT(1) NULL,
  `code_submission_limit` INT NULL,
  `violation_policy` JSON NULL,
  `vision` JSON NULL COMMENT 'camera proctoring settings',
  `total_marks` DOUBLE NULL,
  `question_count` INT NULL,
  `created_by` VARCHAR(64) NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `subject_id` VARCHAR(64) NULL COMMENT 'catalogue subject (NULL for exams created before the subject catalogue)',
  `department_id` VARCHAR(64) NULL COMMENT 'the subject''s department',
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_exams_seq` (`seq`),
  KEY `ix_exams_status` (`status`),
  KEY `ix_exams_created_at` (`created_at`),
  KEY `ix_exams_subject_id` (`subject_id`),
  KEY `ix_exams_department_id` (`department_id`),
  CONSTRAINT `fk_exams_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_exams_subject_id` FOREIGN KEY (`subject_id`) REFERENCES `subjects` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_exams_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Examinations and their settings.';

-- MCQ and coding questions belonging to an exam.
CREATE TABLE IF NOT EXISTS `questions` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `exam_id` VARCHAR(64) NOT NULL,
  `sort_order` INT NULL,
  `type` VARCHAR(16) NULL COMMENT 'mcq | coding',
  `topic` VARCHAR(120) NULL,
  `difficulty` VARCHAR(16) NULL,
  `marks` DOUBLE NULL,
  `question_text` MEDIUMTEXT NULL,
  `options` JSON NULL COMMENT 'MCQ options (array of strings)',
  `correct_answer` INT NULL COMMENT 'MCQ: index of the correct option',
  `explanation` TEXT NULL,
  `title` VARCHAR(200) NULL COMMENT 'coding: problem title',
  `input_format` TEXT NULL,
  `output_format` TEXT NULL,
  `constraints_text` TEXT NULL,
  `examples` JSON NULL COMMENT 'coding: visible test cases',
  `hidden_tests` JSON NULL COMMENT 'coding: hidden test cases (never sent to students)',
  `languages` JSON NULL,
  `starter_code` JSON NULL,
  `time_limit_sec` DOUBLE NULL,
  `memory_limit_mb` INT NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_questions_seq` (`seq`),
  KEY `ix_questions_exam_id_sort_order` (`exam_id`, `sort_order`),
  KEY `ix_questions_type` (`type`),
  CONSTRAINT `fk_questions_exam_id` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='MCQ and coding questions belonging to an exam.';

-- One row per exam attempt: answers, timing, proctoring escalation and the evaluated result.
CREATE TABLE IF NOT EXISTS `attempts` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `student_id` VARCHAR(64) NOT NULL COMMENT 'users.id of the student',
  `exam_id` VARCHAR(64) NOT NULL,
  `exam_title` VARCHAR(200) NULL,
  `subject` VARCHAR(120) NULL,
  `attempt_number` INT NULL,
  `duration` INT NULL,
  `question_ids` JSON NULL,
  `answers` JSON NULL COMMENT 'question id -> saved answer / code draft / review mark',
  `status` VARCHAR(16) NOT NULL COMMENT 'in_progress | submitted',
  `started_at` DATETIME(3) NULL,
  `expires_at` DATETIME(3) NULL,
  `submitted_at` DATETIME(3) NULL,
  `submit_reason` VARCHAR(32) NULL,
  `violation_count` INT NULL,
  `escalation_level` INT NULL,
  `escalation_history` JSON NULL,
  `flagged` TINYINT(1) NULL,
  `flagged_at` DATETIME(3) NULL,
  `flag_reason` VARCHAR(255) NULL,
  `review` JSON NULL COMMENT 'faculty review status with audit history',
  `media_at_start` JSON NULL,
  `vision_at_start` VARCHAR(30) NULL,
  `total_questions` INT NULL,
  `correct_count` INT NULL,
  `incorrect_count` INT NULL,
  `partial_count` INT NULL,
  `unanswered_count` INT NULL,
  `attempted_count` INT NULL,
  `mcq_score` DOUBLE NULL,
  `coding_score` DOUBLE NULL,
  `score` DOUBLE NULL,
  `total_marks` DOUBLE NULL,
  `percentage` DOUBLE NULL,
  `accuracy` DOUBLE NULL,
  `passed` TINYINT(1) NULL,
  `time_taken` INT NULL COMMENT 'seconds',
  `time_remaining` INT NULL COMMENT 'seconds',
  `question_results` JSON NULL,
  `topic_performance` JSON NULL,
  `student_name` VARCHAR(200) NULL COMMENT 'snapshot at attempt start',
  `student_code` VARCHAR(32) NULL COMMENT 'snapshot of the roll number / student ID',
  `department_id` VARCHAR(64) NULL COMMENT 'snapshot: department when the attempt started (history is preserved if the student moves)',
  `section_id` VARCHAR(64) NULL COMMENT 'snapshot: section when the attempt started',
  `batch_id` VARCHAR(64) NULL COMMENT 'snapshot: batch when the attempt started',
  `department_name` VARCHAR(120) NULL,
  `section_name` VARCHAR(20) NULL,
  `batch_label` VARCHAR(20) NULL,
  `qualifying_violation_count` INT NULL COMMENT 'violations that count towards automatic submission',
  `auto_submit_at` INT NULL COMMENT 'qualifying-violation threshold in force for this attempt',
  `calibration` JSON NULL COMMENT 'camera/gaze calibration baseline (numbers only, no images)',
  `last_seen_at` DATETIME(3) NULL COMMENT 'last answer save or heartbeat from the browser',
  `resume_count` INT NULL,
  `hall_ticket_id` VARCHAR(64) NULL COMMENT 'hall ticket (live face verification) this attempt was started with',
  `hall_ticket_number` VARCHAR(40) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attempts_seq` (`seq`),
  KEY `ix_attempts_student_id_exam_id` (`student_id`, `exam_id`),
  KEY `ix_attempts_exam_id_status` (`exam_id`, `status`),
  KEY `ix_attempts_status` (`status`),
  KEY `ix_attempts_started_at` (`started_at`),
  KEY `ix_attempts_department_id_section_id_batch_id` (`department_id`, `section_id`, `batch_id`),
  KEY `ix_attempts_student_code` (`student_code`),
  KEY `ix_attempts_submitted_at` (`submitted_at`),
  CONSTRAINT `fk_attempts_student_id` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_attempts_exam_id` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_attempts_department_id` FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_attempts_section_id` FOREIGN KEY (`section_id`) REFERENCES `sections` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_attempts_batch_id` FOREIGN KEY (`batch_id`) REFERENCES `batches` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='One row per exam attempt: answers, timing, proctoring escalation and the evaluated result.';

-- Graded coding submissions (Judge0 results per test case).
CREATE TABLE IF NOT EXISTS `code_submissions` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `attempt_id` VARCHAR(64) NOT NULL,
  `student_id` VARCHAR(64) NOT NULL,
  `exam_id` VARCHAR(64) NOT NULL,
  `question_id` VARCHAR(64) NOT NULL COMMENT 'no foreign key: submissions are kept even if the question is later edited out of the exam',
  `language` VARCHAR(20) NULL,
  `code` MEDIUMTEXT NULL,
  `submitted_at` DATETIME(3) NULL,
  `status` VARCHAR(32) NULL,
  `passed` INT NULL COMMENT 'test cases passed',
  `total` INT NULL,
  `score` DOUBLE NULL,
  `marks` DOUBLE NULL,
  `provider` VARCHAR(32) NULL,
  `results` JSON NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_code_submissions_seq` (`seq`),
  KEY `ix_code_submissions_attempt_id_question_id` (`attempt_id`, `question_id`),
  KEY `ix_code_submissions_question_id` (`question_id`),
  CONSTRAINT `fk_code_submissions_attempt_id` FOREIGN KEY (`attempt_id`) REFERENCES `attempts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_code_submissions_student_id` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_code_submissions_exam_id` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Graded coding submissions (Judge0 results per test case).';

-- Timestamped face identity checks of students (pre-exam and during exams): decision and scores only, never images or descriptors.
CREATE TABLE IF NOT EXISTS `identity_events` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `registration_number` VARCHAR(40) NULL,
  `exam_id` VARCHAR(64) NULL,
  `attempt_id` VARCHAR(64) NULL,
  `phase` VARCHAR(20) NOT NULL,
  `decision` VARCHAR(24) NOT NULL,
  `similarity` DOUBLE NULL,
  `real_score` DOUBLE NULL COMMENT 'anti-spoofing model: probability of a real face',
  `live_score` DOUBLE NULL COMMENT 'liveness model score',
  `samples` INT NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_identity_events_seq` (`seq`),
  KEY `ix_identity_events_user_id_created_at` (`user_id`, `created_at`),
  KEY `ix_identity_events_attempt_id` (`attempt_id`),
  KEY `ix_identity_events_exam_id` (`exam_id`),
  KEY `ix_identity_events_decision` (`decision`),
  CONSTRAINT `fk_identity_events_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Timestamped face identity checks of students (pre-exam and during exams): decision and scores only, never images or descriptors.';

-- Digital hall tickets: issued only after a live webcam capture matched the student's saved profile photo (decision and scores only, never images).
CREATE TABLE IF NOT EXISTS `hall_tickets` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `ticket_number` VARCHAR(40) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `exam_id` VARCHAR(64) NOT NULL,
  `attempt_id` VARCHAR(64) NULL COMMENT 'set when the student starts the exam with this ticket',
  `status` VARCHAR(16) NOT NULL COMMENT 'issued | used | expired',
  `similarity` DOUBLE NULL COMMENT 'live capture vs saved profile photo (median cosine similarity)',
  `real_score` DOUBLE NULL,
  `live_score` DOUBLE NULL,
  `photo_version` VARCHAR(40) NULL COMMENT 'updatedAt of the profile photo that was matched (a changed photo needs a new verification)',
  `issued_at` DATETIME(3) NULL,
  `expires_at` DATETIME(3) NULL,
  `used_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hall_tickets_seq` (`seq`),
  UNIQUE KEY `uq_hall_tickets_ticket_number` (`ticket_number`),
  KEY `ix_hall_tickets_user_id_exam_id` (`user_id`, `exam_id`),
  KEY `ix_hall_tickets_attempt_id` (`attempt_id`),
  KEY `ix_hall_tickets_status` (`status`),
  CONSTRAINT `fk_hall_tickets_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_hall_tickets_exam_id` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Digital hall tickets: issued only after a live webcam capture matched the student''s saved profile photo (decision and scores only, never images).';

-- Proctoring events (browser, device, camera and audio signals) for faculty review.
CREATE TABLE IF NOT EXISTS `violations` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `attempt_id` VARCHAR(64) NOT NULL,
  `student_id` VARCHAR(64) NOT NULL,
  `exam_id` VARCHAR(64) NOT NULL,
  `type` VARCHAR(40) NOT NULL,
  `occurred_at` DATETIME(3) NULL,
  `received_at` DATETIME(3) NULL,
  `last_seen_at` DATETIME(3) NULL,
  `question_number` INT NULL,
  `severity` VARCHAR(16) NULL,
  `source` VARCHAR(16) NULL,
  `description` VARCHAR(500) NULL,
  `counted` TINYINT(1) NULL,
  `repeat_count` INT NULL,
  `meta` JSON NULL COMMENT 'e.g. detection confidence, duration, model',
  `qualifying` TINYINT(1) NULL COMMENT 'counts towards automatic submission (see constants.js QUALIFYING_TYPES)',
  `review_status` VARCHAR(16) NULL COMMENT 'faculty review of this event: NULL/unreviewed | confirmed | dismissed',
  `reviewed_by_id` VARCHAR(64) NULL,
  `reviewed_by_name` VARCHAR(200) NULL,
  `reviewed_at` DATETIME(3) NULL,
  `review_note` VARCHAR(500) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_violations_seq` (`seq`),
  KEY `ix_violations_attempt_id_occurred_at` (`attempt_id`, `occurred_at`),
  KEY `ix_violations_attempt_id_type` (`attempt_id`, `type`),
  KEY `ix_violations_exam_id` (`exam_id`),
  KEY `ix_violations_occurred_at` (`occurred_at`),
  KEY `ix_violations_attempt_id_qualifying` (`attempt_id`, `qualifying`),
  CONSTRAINT `fk_violations_attempt_id` FOREIGN KEY (`attempt_id`) REFERENCES `attempts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_violations_student_id` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_violations_exam_id` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Proctoring events (browser, device, camera and audio signals) for faculty review.';

-- Per-attempt performance snapshot (topic analysis and recommendations).
CREATE TABLE IF NOT EXISTS `performance` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `student_id` VARCHAR(64) NOT NULL,
  `exam_id` VARCHAR(64) NOT NULL,
  `attempt_id` VARCHAR(64) NOT NULL,
  `topic_performance` JSON NULL,
  `score` DOUBLE NULL,
  `percentage` DOUBLE NULL,
  `accuracy` DOUBLE NULL,
  `strengths` JSON NULL,
  `weaknesses` JSON NULL,
  `recommendations` JSON NULL,
  `created_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_performance_seq` (`seq`),
  KEY `ix_performance_student_id` (`student_id`),
  CONSTRAINT `fk_performance_attempt_id` FOREIGN KEY (`attempt_id`) REFERENCES `attempts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_performance_student_id` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_performance_exam_id` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Per-attempt performance snapshot (topic analysis and recommendations).';

-- Result report (PDF) emails: one row per submitted attempt, so a report is never emailed twice.
CREATE TABLE IF NOT EXISTS `report_deliveries` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `attempt_id` VARCHAR(64) NOT NULL,
  `student_id` VARCHAR(64) NOT NULL,
  `exam_id` VARCHAR(64) NULL,
  `student_name` VARCHAR(200) NULL,
  `exam_title` VARCHAR(200) NULL,
  `department_id` VARCHAR(64) NULL,
  `section_id` VARCHAR(64) NULL,
  `to_email` VARCHAR(254) NULL,
  `status` VARCHAR(16) NULL COMMENT 'pending | sent | failed | skipped',
  `attempts` INT NULL,
  `last_error` VARCHAR(500) NULL,
  `next_attempt_at` DATETIME(3) NULL,
  `sent_at` DATETIME(3) NULL,
  `message_id` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_report_deliveries_seq` (`seq`),
  UNIQUE KEY `uq_report_deliveries_attempt_id` (`attempt_id`),
  KEY `ix_report_deliveries_status_next_attempt_at` (`status`, `next_attempt_at`),
  KEY `ix_report_deliveries_student_id` (`student_id`),
  KEY `ix_report_deliveries_department_id_section_id` (`department_id`, `section_id`),
  CONSTRAINT `fk_report_deliveries_attempt_id` FOREIGN KEY (`attempt_id`) REFERENCES `attempts` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_report_deliveries_student_id` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Result report (PDF) emails: one row per submitted attempt, so a report is never emailed twice.';

-- AI assistant conversation history (one row per user; id = user id).
CREATE TABLE IF NOT EXISTS `chats` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `user_id` VARCHAR(64) NOT NULL,
  `messages` JSON NULL,
  `updated_at` DATETIME(3) NULL,
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_chats_seq` (`seq`),
  UNIQUE KEY `uq_chats_user_id` (`user_id`),
  CONSTRAINT `fk_chats_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='AI assistant conversation history (one row per user; id = user id).';

-- Internal markers, e.g. that demo accounts were provisioned once for this database.
CREATE TABLE IF NOT EXISTS `app_meta` (
  `id` VARCHAR(64) NOT NULL,
  `seq` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT 'insertion order',
  `extra` JSON NULL COMMENT 'additional fields not covered by the columns above',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_app_meta_seq` (`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin COMMENT='Internal markers, e.g. that demo accounts were provisioned once for this database.';
