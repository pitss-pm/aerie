plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val aerieVersionName: String = providers.gradleProperty("aerieVersionName").orNull ?: "0.1.0"
val aerieVersionCode: Int = providers.gradleProperty("aerieVersionCode").orNull?.toIntOrNull() ?: 1

android {
    namespace = "dev.aerie.node"
    compileSdk = 35
    defaultConfig {
        applicationId = "dev.aerie.node"
        minSdk = 21
        targetSdk = 35
        versionCode = aerieVersionCode
        versionName = aerieVersionName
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
}
