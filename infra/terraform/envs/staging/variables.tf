variable "aws_region" {
  type    = string
  default = "us-east-2"
}

variable "base_domain" {
  type = string
}

variable "dns_zone_id" {
  type = string
}

variable "instance_type" {
  type = string
}

variable "db_instance_class" {
  type = string
}

variable "staff_google_domain" {
  type = string
}

variable "email_domain" {
  type = string
}

variable "mail_from" {
  type = string
}

variable "create_email_identity" {
  type    = bool
  default = true
}

variable "legacy_hostnames" {
  type    = list(string)
  default = []
}

variable "legacy_zone_id" {
  type    = string
  default = ""
}

variable "app_config" {
  type    = map(string)
  default = {}
}

variable "alarm_email" {
  type    = string
  default = ""
}
