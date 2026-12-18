# One wildcard certificate covers every customer portal and the admin dashboard:
# acme.<base_domain>, globex.<base_domain>, admin.<base_domain>, ...
resource "aws_acm_certificate" "wildcard" {
  domain_name       = "*.${var.base_domain}"
  validation_method = "DNS"
  lifecycle {
    create_before_destroy = true
  }
  tags = { Name = "${local.prefix}-wildcard" }
}

resource "aws_route53_record" "wildcard_validation" {
  for_each = {
    for o in aws_acm_certificate.wildcard.domain_validation_options : o.domain_name => o
  }
  zone_id         = var.dns_zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "wildcard" {
  certificate_arn         = aws_acm_certificate.wildcard.arn
  validation_record_fqdns = [for r in aws_route53_record.wildcard_validation : r.fqdn]
}

# Old single-customer address(es), kept answering so their links redirect for six months.
resource "aws_acm_certificate" "legacy" {
  count                     = local.legacy ? 1 : 0
  domain_name               = var.legacy_hostnames[0]
  subject_alternative_names = slice(var.legacy_hostnames, 1, length(var.legacy_hostnames))
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
  tags = { Name = "${local.prefix}-legacy" }
}

resource "aws_route53_record" "legacy_validation" {
  for_each = local.legacy ? {
    for o in aws_acm_certificate.legacy[0].domain_validation_options : o.domain_name => o
  } : {}
  zone_id         = local.legacy_zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  records         = [each.value.resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "legacy" {
  count                   = local.legacy ? 1 : 0
  certificate_arn         = aws_acm_certificate.legacy[0].arn
  validation_record_fqdns = [for r in aws_route53_record.legacy_validation : r.fqdn]
}
