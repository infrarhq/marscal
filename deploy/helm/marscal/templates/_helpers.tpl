{{- define "marscal.fullname" -}}
{{- if contains .Chart.Name .Release.Name -}}{{ .Release.Name | trunc 63 | trimSuffix "-" }}{{- else -}}{{ printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}{{- end -}}
{{- end -}}

{{- define "marscal.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{- define "marscal.selector" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "marscal.secretName" -}}
{{- default (include "marscal.fullname" .) .Values.existingSecret -}}
{{- end -}}

{{- define "marscal.image" -}}
{{ required "Set image.repository to a trusted image" .Values.image.repository }}:{{ default .Chart.AppVersion .Values.image.tag }}
{{- end -}}

{{/* Container spec shared by the web and worker Deployments. */}}
{{- define "marscal.container" -}}
image: {{ include "marscal.image" .root }}
imagePullPolicy: {{ .root.Values.image.pullPolicy }}
env:
  - name: MARSCAL_PUBLIC_URL
    value: {{ required "publicUrl is required" .root.Values.publicUrl | quote }}
  - name: MARSCAL_WORKER
    value: {{ .worker | quote }}
  {{- range $k, $v := .root.Values.config }}
  - name: {{ $k }}
    value: {{ $v | quote }}
  {{- end }}
envFrom:
  - secretRef:
      name: {{ include "marscal.secretName" .root }}
securityContext:
  runAsNonRoot: true
  runAsUser: 1000
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities:
    drop: ["ALL"]
volumeMounts:
  - name: tmp
    mountPath: /tmp
{{- end -}}
