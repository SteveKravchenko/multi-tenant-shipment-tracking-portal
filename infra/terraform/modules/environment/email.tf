# Sending domain for invitations, password resets and shipment alerts. New SES accounts start
# in the sandbox: request production access once per account and region (see the ops guide).
resource "aws_sesv2_email_identity" "this" {
  count          = var.create_email_identity ? 1 : 0
  email_identity = var.email_domain
}

resource "aws_route53_record" "dkim" {
  count   = var.create_email_identity ? 3 : 0
  zone_id = var.dns_zone_id
  name    = "${aws_sesv2_email_identity.this[0].dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.email_domain}"
  type    = "CNAME"
  ttl     = 600
  records = ["${aws_sesv2_email_identity.this[0].dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}
