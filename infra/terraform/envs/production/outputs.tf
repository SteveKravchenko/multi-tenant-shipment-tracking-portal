output "admin_url" {
  value = module.environment.admin_url
}

output "load_balancer_dns_name" {
  value = module.environment.load_balancer_dns_name
}

output "app_instance_id" {
  value = module.environment.app_instance_id
}

output "database_endpoint" {
  value = module.environment.database_endpoint
}

output "logos_bucket" {
  value = module.environment.logos_bucket
}

output "ssm_path" {
  value = module.environment.ssm_path
}

output "log_group" {
  value = module.environment.log_group
}
