# Boxy PLM on Google Cloud.
#
#   People -> Google sign-in (IAP) -> Cloud Run (Boxy server) -> Cloud SQL (PostgreSQL)
#
# Nothing here is specific to any company. Every name comes from variables.tf.

data "google_project" "this" {
  project_id = var.project_id
}

locals {
  # Cloud Run gives every service this predictable address.
  public_origin = "https://${var.service_name}-${data.google_project.this.number}.${var.region}.run.app"
  # The value IAP writes into the "audience" of each signed sign-in header.
  iap_audience = "/projects/${data.google_project.this.number}/locations/${var.region}/services/${var.service_name}"
  image_path   = "${var.region}-docker.pkg.dev/${var.project_id}/${var.repository}/${var.service_name}"
}

# ---------- Services this setup needs ----------

resource "google_project_service" "apis" {
  for_each = toset([
    "run.googleapis.com",
    "sqladmin.googleapis.com",
    "secretmanager.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "iap.googleapis.com",
    "iam.googleapis.com",
  ])
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

# ---------- Where container images are kept ----------

resource "google_artifact_registry_repository" "images" {
  project       = var.project_id
  location      = var.region
  repository_id = var.repository
  format        = "DOCKER"
  description   = "Boxy PLM container images"
  depends_on    = [google_project_service.apis]
}

# ---------- Identities with the least access they need ----------

resource "google_service_account" "run" {
  project      = var.project_id
  account_id   = "boxy-run"
  display_name = "Boxy PLM server"
}

resource "google_service_account" "build" {
  project      = var.project_id
  account_id   = "boxy-build"
  display_name = "Boxy PLM build and deploy"
}

resource "google_project_iam_member" "run_sql" {
  project = var.project_id
  role    = "roles/cloudsql.client"
  member  = "serviceAccount:${google_service_account.run.email}"
}

resource "google_project_iam_member" "build_logs" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.build.email}"
}

# gcloud uploads the source to a staging bucket. The build has to read it.
resource "google_project_iam_member" "build_source" {
  project = var.project_id
  role    = "roles/storage.objectViewer"
  member  = "serviceAccount:${google_service_account.build.email}"
}

resource "google_artifact_registry_repository_iam_member" "build_push" {
  project    = var.project_id
  location   = var.region
  repository = google_artifact_registry_repository.images.name
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.build.email}"
}

resource "google_artifact_registry_repository_iam_member" "run_pull" {
  project    = var.project_id
  location   = var.region
  repository = google_artifact_registry_repository.images.name
  role       = "roles/artifactregistry.reader"
  member     = "serviceAccount:${google_service_account.run.email}"
}

# The build may roll out a new image to this one service, acting as its server identity.
resource "google_cloud_run_v2_service_iam_member" "build_deploy" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.boxy.name
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.build.email}"
}

resource "google_service_account_iam_member" "build_acts_as_run" {
  service_account_id = google_service_account.run.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.build.email}"
}

# ---------- Database ----------

resource "random_password" "db" {
  length  = 32
  special = false
}

resource "google_sql_database_instance" "db" {
  project             = var.project_id
  name                = "${var.service_name}-db"
  region              = var.region
  database_version    = "POSTGRES_16"
  deletion_protection = var.deletion_protection

  settings {
    tier              = var.db_tier
    availability_type = "ZONAL"
    disk_autoresize   = true

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
      start_time                     = "03:00"
      backup_retention_settings {
        retained_backups = 14
      }
    }

    ip_configuration {
      # No network is allowed in directly. Cloud Run connects through the
      # built-in Cloud SQL connector, which is authenticated and encrypted.
      ipv4_enabled = true
      ssl_mode     = "ENCRYPTED_ONLY"
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_sql_database" "boxy" {
  project  = var.project_id
  instance = google_sql_database_instance.db.name
  name     = "boxy"
}

resource "google_sql_user" "boxy" {
  project  = var.project_id
  instance = google_sql_database_instance.db.name
  name     = "boxy"
  password = random_password.db.result
}

resource "google_secret_manager_secret" "db_password" {
  project   = var.project_id
  secret_id = "${var.service_name}-db-password"
  replication {
    auto {}
  }
  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_version" "db_password" {
  secret      = google_secret_manager_secret.db_password.id
  secret_data = random_password.db.result
}

resource "google_secret_manager_secret_iam_member" "run_reads_password" {
  project   = var.project_id
  secret_id = google_secret_manager_secret.db_password.secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.run.email}"
}

# ---------- The Boxy server ----------

resource "google_cloud_run_v2_service" "boxy" {
  project             = var.project_id
  name                = var.service_name
  location            = var.region
  deletion_protection = var.deletion_protection
  ingress             = "INGRESS_TRAFFIC_ALL"

  # Google sign-in in front of every request. No public access.
  iap_enabled = true

  template {
    service_account = google_service_account.run.email

    scaling {
      min_instance_count = var.min_instances
      # One instance. Boxy keeps the workspace as a single record and is
      # tested with one server process.
      max_instance_count = 1
    }

    volumes {
      name = "cloudsql"
      cloud_sql_instance {
        instances = [google_sql_database_instance.db.connection_name]
      }
    }

    containers {
      image = var.bootstrap_image

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
      }

      volume_mounts {
        name       = "cloudsql"
        mount_path = "/cloudsql"
      }

      env {
        name  = "BOXY_HOSTED"
        value = "1"
      }
      env {
        name  = "BOXY_AUTH"
        value = "iap"
      }
      env {
        name  = "BOXY_BOOTSTRAP"
        value = "1"
      }
      env {
        name  = "PUBLIC_ORIGIN"
        value = local.public_origin
      }
      env {
        name  = "IAP_AUDIENCE"
        value = local.iap_audience
      }
      env {
        name  = "IAP_DOMAIN"
        value = var.allowed_domain
      }
      env {
        name  = "BOXY_ADMIN_EMAIL"
        value = var.admin_email
      }
      env {
        name  = "CLOUD_SQL_INSTANCE"
        value = google_sql_database_instance.db.connection_name
      }
      env {
        name  = "DB_NAME"
        value = google_sql_database.boxy.name
      }
      env {
        name  = "DB_USER"
        value = google_sql_user.boxy.name
      }
      env {
        name = "DB_PASSWORD"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.db_password.secret_id
            version = "latest"
          }
        }
      }
    }
  }

  # Cloud Build decides which image runs. Terraform owns everything else.
  lifecycle {
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_project_service.apis,
    google_secret_manager_secret_version.db_password,
    google_secret_manager_secret_iam_member.run_reads_password,
    google_project_iam_member.run_sql,
  ]
}

# ---------- Google sign-in (Identity-Aware Proxy) ----------

# IAP's own identity in this project. It forwards signed-in requests to the service.
resource "google_project_service_identity" "iap" {
  provider = google-beta
  project  = var.project_id
  service  = "iap.googleapis.com"

  depends_on = [google_project_service.apis]
}

resource "google_cloud_run_v2_service_iam_member" "iap_invokes" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.boxy.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:service-${data.google_project.this.number}@gcp-sa-iap.iam.gserviceaccount.com"

  depends_on = [google_project_service_identity.iap]
}

# Who may get past Google sign-in. What they can do inside Boxy is set in
# Boxy itself, under Permissions.
resource "google_iap_web_cloud_run_service_iam_member" "people" {
  for_each               = toset(var.members)
  project                = var.project_id
  location               = var.region
  cloud_run_service_name = google_cloud_run_v2_service.boxy.name
  role                   = "roles/iap.httpsResourceAccessor"
  member                 = each.value
}
