output "base_domain" {
  value = var.base_domain
}

output "admin_url" {
  value = "https://admin.${var.base_domain}"
}

output "load_balancer_dns_name" {
  value = aws_lb.this.dns_name
}

output "app_instance_id" {
  description = "Target of deploys (SSM Run Command) and of SSM Session Manager for shell access."
  value       = aws_instance.app.id
}

output "database_endpoint" {
  value = aws_db_instance.this.address
}

output "database_secret_arn" {
  value = aws_db_instance.this.master_user_secret[0].secret_arn
}

output "logos_bucket" {
  value = aws_s3_bucket.logos.bucket
}

output "ssm_path" {
  value = local.ssm_path
}

output "log_group" {
  value = aws_cloudwatch_log_group.app.name
}

output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}
