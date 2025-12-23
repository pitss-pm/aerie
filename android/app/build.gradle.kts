plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.aerie.node"
    compileSdk = 35
    defaultConfig {
        applicationId = "dev.aerie.node"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    // Built by `make android-aar` (gomobile bind) from ../mobile.
    implementation(files("libs/aerie.aar"))
    implementation("androidx.core:core-ktx:1.15.0")
}
