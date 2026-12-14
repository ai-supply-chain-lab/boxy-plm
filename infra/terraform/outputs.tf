output "url" {
  description = "Open Boxy here. Use this exact address."
  value       = local.public_origin
}

output "iap_audience" {
  description = "The audience Boxy expects in the Google sign-in header."
  value       = local.iap_audience
}

output "image" {
  description = "Where Cloud Build stores the Boxy container image."
  value       = local.image_path
}

output "build_command" {
  description = "Run this from the plm-app folder to build and roll out Boxy."
  value       = "gcloud builds submit --config=cloudbuild.yaml --project=${var.project_id} --region=${var.region} --service-account=${google_service_account.build.id} --substitutions=_REGION=${var.region},_SERVICE_NAME=${var.service_name},_REPOSITORY=${var.repository}"
}

output "database_instance" {
  description = "Cloud SQL instance. Backups and point-in-time recovery are on."
  value       = google_sql_database_instance.db.connection_name
}
