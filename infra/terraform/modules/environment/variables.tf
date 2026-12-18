variable "name" {
  description = "Environment name, used in resource names and the SSM path: staging or production."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,20}$", var.name))
    error_message = "Use lower-case letters, digits and hyphens."
  }
}

variable "base_domain" {
  description = "Portals live at <slug>.<base_domain> and staff at admin.<base_domain>, e.g. portal.example.com."
  type        = string
}

variable "dns_zone_id" {
  description = "Route 53 hosted zone that contains base_domain (and email_domain)."
  type        = string
}

variable "vpc_cidr" {
  description = "Address range of this environment's VPC."
  type        = string
  default     = "10.40.0.0/16"
}

variable "instance_type" {
  description = "EC2 instance type for the app host (API, worker)."
  type        = string
  default     = "t3.small"
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "db_allocated_storage_gb" {
  type    = number
  default = 20
}

variable "db_max_allocated_storage_gb" {
  description = "Storage autoscaling ceiling."
  type        = number
  default     = 100
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "db_backup_retention_days" {
  type    = number
  default = 7
}

variable "deletion_protection" {
  description = "Protect the database and load balancer from deletion (production)."
  type        = bool
  default     = false
}

variable "log_retention_days" {
  type    = number
  default = 30
}

variable "staff_google_domain" {
  description = "Company Google Workspace domain; only its accounts can sign in to admin.<base_domain>."
  type        = string
}

variable "email_domain" {
  description = "Domain alert and invitation emails are sent from (SES identity, DKIM records added to dns_zone_id)."
  type        = string
}

variable "mail_from" {
  description = "From address for portal emails; must be on email_domain."
  type        = string
}

variable "create_email_identity" {
  description = "Create the SES identity for email_domain here. Turn off if another stack in this account and region already owns it."
  type        = bool
  default     = true
}

variable "legacy_hostnames" {
  description = "Old single-customer hostnames to keep answering (they redirect to the first customer's portal)."
  type        = list(string)
  default     = []
}

variable "legacy_zone_id" {
  description = "Route 53 zone of the legacy hostnames (defaults to dns_zone_id)."
  type        = string
  default     = ""
}

variable "app_config" {
  description = "Non-secret app settings written to SSM (COMPANY_NAME, SUPPORT_PHONE, TMS_BASE_URL, LEGACY_*, ...)."
  type        = map(string)
  default     = {}
}

variable "secret_names" {
  description = "Secret settings created as SecureString placeholders; set the real values with the AWS CLI, never in Terraform."
  type        = list(string)
  default     = ["TMS_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]
}

variable "alarm_email" {
  description = "Address subscribed to alarm notifications (confirm the subscription email). Empty for none."
  type        = string
  default     = ""
}
