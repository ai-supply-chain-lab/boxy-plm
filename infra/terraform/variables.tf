variable "project_id" {
  description = "Google Cloud project that will hold Boxy. Use a project of your own."
  type        = string
}

variable "region" {
  description = "Region for Cloud Run, Cloud SQL and the image repository, for example us-central1."
  type        = string
}

variable "service_name" {
  description = "Name of the Cloud Run service."
  type        = string
  default     = "boxy-plm"
}

variable "repository" {
  description = "Name of the Artifact Registry repository for container images."
  type        = string
  default     = "boxy"
}

variable "admin_email" {
  description = "Google account of the first Boxy Admin. This person adds everyone else under Permissions, People."
  type        = string
}

variable "members" {
  description = "Who may pass Google sign-in. Use the forms user:name@example.com, group:team@example.com or domain:example.com."
  type        = list(string)
}

variable "allowed_domain" {
  description = "Optional. Only accept accounts from this Google Workspace domain, for example example.com. Leave empty to rely on the members list alone."
  type        = string
  default     = ""
}

variable "db_tier" {
  description = "Cloud SQL machine size. db-g1-small suits a pilot of about 40 people."
  type        = string
  default     = "db-g1-small"
}

variable "deletion_protection" {
  description = "Protect the database and the service from accidental deletion. Set to false only to tear a test down."
  type        = bool
  default     = true
}

variable "min_instances" {
  description = "Keep this many server instances warm. 0 costs nothing while idle but the first page load takes a few seconds."
  type        = number
  default     = 0
}

variable "bootstrap_image" {
  description = "Placeholder image for the first terraform apply. Cloud Build replaces it with the real Boxy image."
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
