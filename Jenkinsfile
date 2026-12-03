// Jenkinsfile for objectle: static analysis and tests, then build the image. Modelled on city-pulse's.
// The registry address is not in this public repo: it comes from the Jenkins
// global environment variable LAN_REGISTRY.
//
// A green main build is deployed by rewriting the image line (marked
// `# objectle-image`) in thales-kubernetes, which Flux then applies.

pipeline {
    agent {
        kubernetes {
            yaml """
apiVersion: v1
kind: Pod
metadata:
  labels:
    jenkins: agent
spec:
  serviceAccountName: jenkins
  containers:
  - name: node
    image: node:26.13.1-alpine3.24
    command:
    - sleep
    args:
    - 99d
  - name: kaniko
    image: gcr.io/kaniko-project/executor:debug
    command:
    - sleep
    args:
    - 99d
    # The 1Gi LimitRange default OOM-kills the executor mid-build.
    resources:
      requests: {cpu: 200m, memory: 256Mi}
      limits: {cpu: "1", memory: 4Gi}
  - name: git
    image: alpine/git:2.54.0
    command:
    - sleep
    args:
    - 99d
  # Throwaway database for the Postgres Result counter tests; pod-local and
  # gone with the pod, so its password is not a secret.
  - name: postgres
    image: postgres:16-alpine
    env:
    - name: POSTGRES_PASSWORD
      value: objectle-test
    resources:
      requests:
        memory: 128Mi
      limits:
        memory: 256Mi
  # Static analysis (tools/lint.sh); the JS check reuses the node container.
  # Small requests: the jenkins quota is 2 CPU in all.
  - name: python
    image: python:3.14.10-slim-trixie
    command:
    - sleep
    args:
    - 99d
    resources:
      requests: {cpu: 50m, memory: 128Mi}
      limits: {cpu: "1", memory: 2Gi}
  - name: gitleaks
    image: zricethezav/gitleaks:v8.30.1
    command:
    - sleep
    args:
    - 99d
    resources:
      requests: {cpu: 50m, memory: 64Mi}
      limits: {cpu: 500m, memory: 256Mi}
  - name: trivy
    image: aquasec/trivy:0.74.0
    command:
    - sleep
    args:
    - 99d
    resources:
      requests: {cpu: 50m, memory: 128Mi}
      limits: {cpu: "1", memory: 1Gi}
"""
        }
    }

    environment {
        IMAGE_NAME = 'objectle'
        PNPM = 'npx --yes pnpm@12.23.0'
        MANIFEST_REPO = 'git@github.com:jasonharker/thales-kubernetes.git'
        MANIFEST_FILES = 'apps/objectle/deployment.yaml'
    }

    stages {
        // Every branch. Any finding fails the build; tools/lint.sh runs the same checks locally.
        stage('Static Analysis') {
            parallel {
                stage('TypeScript, Markdown') {
                    steps { container('node') { sh 'tools/lint.sh js' } }
                }
                stage('YAML, Dockerfile, shell, SAST') {
                    steps { container('python') { sh 'tools/lint.sh py' } }
                    post { always { archiveArtifacts artifacts: 'semgrep.sarif', allowEmptyArchive: true } }
                }
                stage('Secrets') {
                    steps { container('gitleaks') { sh 'tools/lint.sh secrets' } }
                }
                stage('Dependencies, misconfig') {
                    steps { container('trivy') { sh 'tools/lint.sh deps' } }
                    post { always { archiveArtifacts artifacts: 'trivy-fs.sarif', allowEmptyArchive: true } }
                }
            }
        }

        stage('Test') {
            environment {
                OBJECTLE_TEST_DATABASE_URL = 'postgres://postgres:objectle-test@localhost:5432/postgres'
            }
            steps {
                container('postgres') {
                    // Over TCP, so the image's initdb-only socket server does not count as ready.
                    timeout(time: 2, unit: 'MINUTES') {
                        sh 'until pg_isready -h localhost -U postgres; do sleep 1; done'
                    }
                }
                container('node') {
                    sh '$PNPM install --frozen-lockfile && $PNPM typecheck && $PNPM test && $PNPM build'
                }
            }
        }

        stage('Build Image') {
            when { branch 'main' }
            steps {
                container('kaniko') {
                    script {
                        if (!env.LAN_REGISTRY) {
                            error 'LAN_REGISTRY is not set in the Jenkins global environment'
                        }
                    }
                    sh """
                        /kaniko/executor \\
                            --context=\$(pwd) \\
                            --dockerfile=Dockerfile \\
                            --destination=\${LAN_REGISTRY}/${IMAGE_NAME}:${GIT_COMMIT.take(8)} \\
                            --insecure \\
                            --skip-tls-verify \\
                            --cache=true \\
                            --cache-repo=\${LAN_REGISTRY}/${IMAGE_NAME}-cache
                    """
                }
            }
        }

        stage('Deploy') {
            when { branch 'main' }
            steps {
                container('git') {
                    withCredentials([sshUserPrivateKey(credentialsId: 'github-ssh-deploy-key', keyFileVariable: 'SSH_KEY')]) {
                        script {
                            def shortCommit = GIT_COMMIT.take(8)
                            sh """
                                git config --global user.email "jenkins@users.noreply.github.com"
                                git config --global user.name "Jenkins CI"
                                mkdir -p ~/.ssh
                                cp \${SSH_KEY} ~/.ssh/id_ed25519
                                chmod 600 ~/.ssh/id_ed25519
                                ssh-keyscan github.com >> ~/.ssh/known_hosts

                                git clone ${MANIFEST_REPO} k8s-manifests
                                cd k8s-manifests
                                sed -i "s|image: .* # objectle-image\$|image: \${LAN_REGISTRY}/${IMAGE_NAME}:${shortCommit} # objectle-image|" ${MANIFEST_FILES}
                                git diff ${MANIFEST_FILES}
                                git add ${MANIFEST_FILES}
                                git commit -m "🚀 Deploy ${IMAGE_NAME}:${shortCommit} (build #${BUILD_NUMBER})" || echo "No changes to commit"
                                git push origin main
                            """
                        }
                    }
                }
            }
        }
    }

    post {
        success {
            echo "Built ${IMAGE_NAME}:${GIT_COMMIT.take(8)}"
        }
    }
}
