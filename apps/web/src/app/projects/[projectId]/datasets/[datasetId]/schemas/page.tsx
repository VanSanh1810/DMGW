'use client';

import {
  type ActivateDatasetSchemaResponseDto,
  Permission,
  type SchemaFieldDefinitionDto,
  SchemaFieldDataType,
  SchemaVersionStatus,
  type ValidationRuleDto,
  ValidationRuleStatus,
  ValidationRuleType,
  ValidationSeverity,
} from '@dmgw/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AppShell, ErrorAlert } from '@/components/app-shell';
import { datasetApi } from '@/lib/dataset-api';
import { hasProjectPermission } from '@/lib/rbac';
import { useAuth } from '@/providers/app-providers';
import { useWorkspace } from '@/providers/workspace-context';

interface EditableFieldRow {
  name: string;
  dataType: SchemaFieldDataType;
  required: boolean;
  nullable: boolean;
  defaultValue: string;
  description: string;
  isBusinessKey: boolean;
}

const DATA_TYPES = Object.values(SchemaFieldDataType);
const RULE_TYPES = Object.values(ValidationRuleType);
const SEVERITIES = Object.values(ValidationSeverity);

function emptyFieldRow(): EditableFieldRow {
  return {
    name: '',
    dataType: SchemaFieldDataType.STRING,
    required: true,
    nullable: false,
    defaultValue: '',
    description: '',
    isBusinessKey: false,
  };
}

function parseRuleConfigJson(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw.trim() || '{}');
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('ruleConfig must be a valid JSON object');
  }
  return parsed as Record<string, unknown>;
}

export default function DatasetSchemasPage() {
  const { projectId, datasetId } = useParams<{ projectId: string; datasetId: string }>();
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const { selectedProjectId, setSelectedProjectId, projects } = useWorkspace();

  const project = projects.find((p) => p.id === projectId);
  const canManage = hasProjectPermission(
    me,
    projectId,
    Permission.SCHEMA_MANAGE,
    project?.organizationId,
  );

  const [error, setError] = useState<unknown>(null);
  const [activationSummary, setActivationSummary] =
    useState<ActivateDatasetSchemaResponseDto | null>(null);

  // Validation Rules state
  const [ruleCode, setRuleCode] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleFieldName, setRuleFieldName] = useState('');
  const [ruleType, setRuleType] = useState<ValidationRuleType>(ValidationRuleType.REQUIRED);
  const [ruleSeverity, setRuleSeverity] = useState<ValidationSeverity>(ValidationSeverity.ERROR);
  const [ruleConfigText, setRuleConfigText] = useState('{}');
  const [ruleErrorMsg, setRuleErrorMsg] = useState('');

  const [editingRule, setEditingRule] = useState<ValidationRuleDto | null>(null);
  const [editRuleName, setEditRuleName] = useState('');
  const [editRuleFieldName, setEditRuleFieldName] = useState('');
  const [editRuleStatus, setEditRuleStatus] = useState<ValidationRuleStatus>(
    ValidationRuleStatus.ACTIVE,
  );

  const [addingVersionRuleId, setAddingVersionRuleId] = useState<string | null>(null);
  const [newVerSeverity, setNewVerSeverity] = useState<ValidationSeverity>(
    ValidationSeverity.ERROR,
  );
  const [newVerConfigText, setNewVerConfigText] = useState('{}');
  const [newVerErrorMsg, setNewVerErrorMsg] = useState('');

  // Schema Versions & Draft Editor state
  const [selectedSchemaId, setSelectedSchemaId] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [fields, setFields] = useState<EditableFieldRow[]>([emptyFieldRow()]);
  const [attachedRuleVersions, setAttachedRuleVersions] = useState<Record<string, string>>({});
  const [changeNote, setChangeNote] = useState('');

  useEffect(() => {
    if (projectId && selectedProjectId !== projectId) {
      setSelectedProjectId(projectId);
    }
  }, [projectId, selectedProjectId, setSelectedProjectId]);

  const datasetQuery = useQuery({
    queryKey: ['dataset', datasetId],
    queryFn: () => datasetApi.getDataset(datasetId),
    enabled: Boolean(me && datasetId),
  });

  const rulesQuery = useQuery({
    queryKey: ['validation-rules', datasetId],
    queryFn: () => datasetApi.listValidationRules(datasetId),
    enabled: Boolean(me && datasetId),
  });

  const schemasQuery = useQuery({
    queryKey: ['schemas', datasetId],
    queryFn: () => datasetApi.listSchemas(datasetId),
    enabled: Boolean(me && datasetId),
  });

  const selectedSchemaQuery = useQuery({
    queryKey: ['schema', datasetId, selectedSchemaId],
    queryFn: () => datasetApi.getSchema(datasetId, selectedSchemaId!),
    enabled: Boolean(me && datasetId && selectedSchemaId),
  });

  const dataset = datasetQuery.data;
  const rules = rulesQuery.data ?? [];
  const schemas = schemasQuery.data ?? [];
  const selectedSchema = selectedSchemaQuery.data;

  const isBkLocked = Boolean(dataset?.isBusinessKeyLocked && dataset?.activeSchemaVersion);
  const lockedBkColumns = dataset?.activeSchemaVersion?.businessKeyColumns ?? [];

  const createRuleMutation = useMutation({
    mutationFn: () => {
      const ruleConfig = parseRuleConfigJson(ruleConfigText);
      return datasetApi.createValidationRule(datasetId, {
        code: ruleCode.trim(),
        name: ruleName.trim(),
        fieldName: ruleFieldName.trim() || null,
        ruleType,
        severity: ruleSeverity,
        ruleConfig,
        errorMessageTemplate: ruleErrorMsg.trim() || null,
      });
    },
    onSuccess: async () => {
      setError(null);
      setRuleCode('');
      setRuleName('');
      setRuleFieldName('');
      setRuleConfigText('{}');
      setRuleErrorMsg('');
      await queryClient.invalidateQueries({ queryKey: ['validation-rules', datasetId] });
    },
    onError: (err) => setError(err),
  });

  const updateRuleMutation = useMutation({
    mutationFn: (rule: ValidationRuleDto) =>
      datasetApi.updateValidationRule(datasetId, rule.id, {
        name: editRuleName.trim(),
        status: editRuleStatus,
        ...(rule.isFieldNameLocked ? {} : { fieldName: editRuleFieldName.trim() || null }),
      }),
    onSuccess: async () => {
      setError(null);
      setEditingRule(null);
      await queryClient.invalidateQueries({ queryKey: ['validation-rules', datasetId] });
    },
    onError: (err) => setError(err),
  });

  const createRuleVersionMutation = useMutation({
    mutationFn: (ruleId: string) => {
      const ruleConfig = parseRuleConfigJson(newVerConfigText);
      return datasetApi.createValidationRuleVersion(datasetId, ruleId, {
        severity: newVerSeverity,
        ruleConfig,
        errorMessageTemplate: newVerErrorMsg.trim() || null,
      });
    },
    onSuccess: async () => {
      setError(null);
      setAddingVersionRuleId(null);
      setNewVerConfigText('{}');
      setNewVerErrorMsg('');
      await queryClient.invalidateQueries({ queryKey: ['validation-rules', datasetId] });
    },
    onError: (err) => setError(err),
  });

  const saveSchemaMutation = useMutation({
    mutationFn: () => {
      const fieldsDefinition: SchemaFieldDefinitionDto[] = fields.map((f) => ({
        name: f.name.trim(),
        dataType: f.dataType,
        required: f.isBusinessKey ? true : f.required,
        nullable: f.isBusinessKey ? false : f.nullable,
        defaultValue: f.defaultValue.trim() === '' ? null : f.defaultValue.trim(),
        description: f.description.trim() || null,
      }));
      const businessKeyColumns = isBkLocked
        ? lockedBkColumns
        : fields.filter((f) => f.isBusinessKey).map((f) => f.name.trim());
      const validationRuleVersionIds = Object.values(attachedRuleVersions).filter(Boolean);
      const payload = {
        fieldsDefinition,
        businessKeyColumns,
        validationRuleVersionIds,
        changeNote: changeNote.trim() || null,
      };
      return editingDraftId
        ? datasetApi.updateSchema(datasetId, editingDraftId, payload)
        : datasetApi.createSchema(datasetId, payload);
    },
    onSuccess: async (saved) => {
      setError(null);
      setEditingDraftId(null);
      setSelectedSchemaId(saved.id);
      setFields([emptyFieldRow()]);
      setAttachedRuleVersions({});
      setChangeNote('');
      await queryClient.invalidateQueries({ queryKey: ['schemas', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['schema', datasetId, saved.id] });
    },
    onError: (err) => setError(err),
  });

  const activateSchemaMutation = useMutation({
    mutationFn: (schemaVersionId: string) => datasetApi.activateSchema(datasetId, schemaVersionId),
    onSuccess: async (res) => {
      setError(null);
      setActivationSummary(res);
      setSelectedSchemaId(res.schemaVersion.id);
      await queryClient.invalidateQueries({ queryKey: ['schemas', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['schema', datasetId, res.schemaVersion.id] });
      await queryClient.invalidateQueries({ queryKey: ['dataset', datasetId] });
      await queryClient.invalidateQueries({ queryKey: ['datasets', projectId] });
      await queryClient.invalidateQueries({ queryKey: ['validation-rules', datasetId] });
    },
    onError: (err) => setError(err),
  });

  function loadDraftIntoEditor(schema: NonNullable<typeof selectedSchema>) {
    setEditingDraftId(schema.id);
    setFields(
      schema.fieldsDefinition.map((f) => ({
        name: f.name,
        dataType: f.dataType,
        required: f.required,
        nullable: f.nullable,
        defaultValue: f.defaultValue === null || f.defaultValue === undefined ? '' : String(f.defaultValue),
        description: f.description ?? '',
        isBusinessKey: schema.businessKeyColumns.includes(f.name),
      })),
    );
    const attached: Record<string, string> = {};
    for (const r of schema.validationRules) {
      attached[r.validationRuleId] = r.validationRuleVersionId;
    }
    setAttachedRuleVersions(attached);
    setChangeNote(schema.changeNote ?? '');
  }

  function updateField(index: number, patch: Partial<EditableFieldRow>) {
    setFields((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        const next = { ...row, ...patch };
        if (next.dataType === SchemaFieldDataType.JSON) {
          next.isBusinessKey = false;
        }
        if (next.isBusinessKey) {
          next.required = true;
          next.nullable = false;
        }
        return next;
      }),
    );
  }

  const activeRules = rules.filter((r) => r.status === ValidationRuleStatus.ACTIVE);

  return (
    <AppShell
      title={dataset ? `Schemas & Rules — ${dataset.name}` : 'Schema Management'}
      subtitle="Define validation rules, edit DRAFT schemas, and activate canonical dataset schemas"
    >
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href={`/projects/${projectId}/datasets/${datasetId}`}
            data-testid="back-to-dataset-detail"
            className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
          >
            &larr; Back to Dataset Detail
          </Link>
        </div>

        <ErrorAlert
          error={
            error ??
            datasetQuery.error ??
            rulesQuery.error ??
            schemasQuery.error ??
            selectedSchemaQuery.error
          }
          testId="schemas-error"
        />

        {activationSummary && (
          <div
            data-testid="schema-activation-summary"
            className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
          >
            <p className="font-semibold">
              Activated Schema v{activationSummary.schemaVersion.versionNumber}
            </p>
            <p className="mt-0.5 text-xs text-emerald-800">
              Previous active schema:{' '}
              {activationSummary.previousActiveSchemaVersionId ?? 'None'} | Marked UNAVAILABLE:{' '}
              {activationSummary.unavailableChangeRequestCount} Change Request(s),{' '}
              {activationSummary.unavailableChangeSetCount} Change Set(s).
            </p>
          </div>
        )}

        {/* SECTION 1: VALIDATION RULES */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Validation Rules</h2>

          {canManage && (
            <form
              data-testid="create-rule-form"
              onSubmit={(e) => {
                e.preventDefault();
                createRuleMutation.mutate();
              }}
              className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700">Code</label>
                <input
                  required
                  data-testid="create-rule-code"
                  value={ruleCode}
                  onChange={(e) => setRuleCode(e.target.value)}
                  placeholder="RULE_ASSET_CODE"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Name</label>
                <input
                  required
                  data-testid="create-rule-name"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="Asset Code Required"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Field Name</label>
                <input
                  data-testid="create-rule-field-name"
                  value={ruleFieldName}
                  onChange={(e) => setRuleFieldName(e.target.value)}
                  placeholder="asset_code"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Rule Type</label>
                <select
                  data-testid="create-rule-type"
                  value={ruleType}
                  onChange={(e) => setRuleType(e.target.value as ValidationRuleType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  {RULE_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Severity</label>
                <select
                  data-testid="create-rule-severity"
                  value={ruleSeverity}
                  onChange={(e) => setRuleSeverity(e.target.value as ValidationSeverity)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  {SEVERITIES.map((sev) => (
                    <option key={sev} value={sev}>
                      {sev}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Error Message Template
                </label>
                <input
                  data-testid="create-rule-error-template"
                  value={ruleErrorMsg}
                  onChange={(e) => setRuleErrorMsg(e.target.value)}
                  placeholder="Optional message template"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="block text-xs font-medium text-slate-700">
                  Rule Config (JSON)
                </label>
                <textarea
                  rows={2}
                  data-testid="create-rule-config"
                  value={ruleConfigText}
                  onChange={(e) => setRuleConfigText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <button
                  type="submit"
                  disabled={createRuleMutation.isPending}
                  data-testid="create-rule-submit"
                  className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {createRuleMutation.isPending ? 'Creating...' : 'Create Validation Rule'}
                </button>
              </div>
            </form>
          )}

          <div className="mt-4 space-y-3" data-testid="validation-rules-list">
            {rules.map((rule) => {
              const isEditing = editingRule?.id === rule.id;
              const isAddingVer = addingVersionRuleId === rule.id;
              const versions = rule.versions ?? (rule.latestVersion ? [rule.latestVersion] : []);

              return (
                <div
                  key={rule.id}
                  data-testid={`validation-rule-card-${rule.id}`}
                  className="rounded-lg border border-slate-200 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {rule.code}
                        </span>
                        <span className="text-sm font-medium text-slate-900">{rule.name}</span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                          {rule.ruleType}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                            rule.status === ValidationRuleStatus.ACTIVE
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {rule.status}
                        </span>
                        {rule.isFieldNameLocked && (
                          <span
                            data-testid={`rule-field-locked-${rule.id}`}
                            className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800"
                          >
                            Field Locked (CONFLICT-05)
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        Field:{' '}
                        <span className="font-mono text-slate-800">{rule.fieldName ?? '—'}</span>
                      </p>
                    </div>

                    {canManage && !isEditing && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          data-testid={`edit-rule-${rule.id}`}
                          onClick={() => {
                            setEditingRule(rule);
                            setEditRuleName(rule.name);
                            setEditRuleFieldName(rule.fieldName ?? '');
                            setEditRuleStatus(rule.status);
                          }}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Edit Rule
                        </button>
                        <button
                          type="button"
                          data-testid={`add-rule-version-${rule.id}`}
                          onClick={() => {
                            setAddingVersionRuleId(isAddingVer ? null : rule.id);
                            setNewVerSeverity(
                              rule.latestVersion?.severity ?? ValidationSeverity.ERROR,
                            );
                            setNewVerConfigText(
                              JSON.stringify(rule.latestVersion?.ruleConfig ?? {}, null, 2),
                            );
                            setNewVerErrorMsg(rule.latestVersion?.errorMessageTemplate ?? '');
                          }}
                          className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          + New Version
                        </button>
                      </div>
                    )}
                  </div>

                  {isEditing && (
                    <form
                      data-testid={`edit-rule-form-${rule.id}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        updateRuleMutation.mutate(rule);
                      }}
                      className="mt-3 grid gap-3 rounded border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3"
                    >
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Name</label>
                        <input
                          required
                          data-testid={`edit-rule-name-${rule.id}`}
                          value={editRuleName}
                          onChange={(e) => setEditRuleName(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Field Name
                        </label>
                        <input
                          disabled={rule.isFieldNameLocked}
                          data-testid={`edit-rule-field-name-${rule.id}`}
                          value={editRuleFieldName}
                          onChange={(e) => setEditRuleFieldName(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs disabled:bg-slate-100 disabled:text-slate-400"
                        />
                        {rule.isFieldNameLocked && (
                          <p className="mt-1 text-[11px] text-amber-700">
                            Locked (CONFLICT-05): attached to an ACTIVE or ARCHIVED schema.
                          </p>
                        )}
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Status</label>
                        <select
                          data-testid={`edit-rule-status-${rule.id}`}
                          value={editRuleStatus}
                          onChange={(e) => setEditRuleStatus(e.target.value as ValidationRuleStatus)}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        >
                          <option value={ValidationRuleStatus.ACTIVE}>ACTIVE</option>
                          <option value={ValidationRuleStatus.ARCHIVED}>ARCHIVED</option>
                        </select>
                      </div>
                      <div className="flex gap-2 sm:col-span-3">
                        <button
                          type="submit"
                          disabled={updateRuleMutation.isPending}
                          data-testid={`save-rule-${rule.id}`}
                          className="rounded bg-indigo-600 px-3 py-1 text-xs font-semibold text-white"
                        >
                          Save Rule
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingRule(null)}
                          className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {isAddingVer && (
                    <form
                      data-testid={`add-rule-version-form-${rule.id}`}
                      onSubmit={(e) => {
                        e.preventDefault();
                        createRuleVersionMutation.mutate(rule.id);
                      }}
                      className="mt-3 grid gap-3 rounded border border-indigo-200 bg-indigo-50/40 p-3 sm:grid-cols-2"
                    >
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Severity</label>
                        <select
                          data-testid={`new-rule-ver-severity-${rule.id}`}
                          value={newVerSeverity}
                          onChange={(e) => setNewVerSeverity(e.target.value as ValidationSeverity)}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        >
                          {SEVERITIES.map((sev) => (
                            <option key={sev} value={sev}>
                              {sev}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Error Message Template
                        </label>
                        <input
                          data-testid={`new-rule-ver-template-${rule.id}`}
                          value={newVerErrorMsg}
                          onChange={(e) => setNewVerErrorMsg(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Rule Config (JSON)
                        </label>
                        <textarea
                          rows={2}
                          data-testid={`new-rule-ver-config-${rule.id}`}
                          value={newVerConfigText}
                          onChange={(e) => setNewVerConfigText(e.target.value)}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs"
                        />
                      </div>
                      <div className="flex gap-2 sm:col-span-2">
                        <button
                          type="submit"
                          disabled={createRuleVersionMutation.isPending}
                          data-testid={`submit-rule-ver-${rule.id}`}
                          className="rounded bg-indigo-600 px-3 py-1 text-xs font-semibold text-white"
                        >
                          Create Version
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingVersionRuleId(null)}
                          className="rounded border border-slate-300 bg-white px-3 py-1 text-xs text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {versions.length > 0 && (
                    <div className="mt-3 space-y-1 border-t border-slate-100 pt-2">
                      {versions.map((v) => (
                        <div
                          key={v.id}
                          data-testid={`rule-version-${v.id}`}
                          className="flex flex-wrap items-center gap-3 text-xs text-slate-600"
                        >
                          <span className="font-mono font-semibold text-slate-800">
                            v{v.versionNumber}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium">
                            {v.severity}
                          </span>
                          <code className="rounded bg-slate-50 px-1.5 py-0.5 font-mono text-[11px]">
                            {JSON.stringify(v.ruleConfig)}
                          </code>
                          {v.errorMessageTemplate && (
                            <span className="italic text-slate-500">
                              &ldquo;{v.errorMessageTemplate}&rdquo;
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {rules.length === 0 && (
              <p className="text-sm text-slate-500">No validation rules defined yet.</p>
            )}
          </div>
        </section>

        {/* SECTION 2: SCHEMA VERSIONS HISTORY & DETAIL */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Schema Version History</h2>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="schemas-table">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Version</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Business Keys</th>
                  <th className="py-2 pr-4">Fields</th>
                  <th className="py-2 pr-4">Rules</th>
                  <th className="py-2 pr-4">Change Note</th>
                  <th className="py-2 pr-4">Activated At</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {schemas.map((sv) => (
                  <tr
                    key={sv.id}
                    data-testid={`schema-row-${sv.id}`}
                    onClick={() => setSelectedSchemaId(sv.id)}
                    className={`cursor-pointer transition hover:bg-slate-50 ${
                      selectedSchemaId === sv.id ? 'bg-indigo-50/50' : ''
                    }`}
                  >
                    <td className="py-2.5 pr-4 font-mono font-semibold text-slate-900">
                      v{sv.versionNumber}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        data-testid={`schema-status-${sv.id}`}
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          sv.status === SchemaVersionStatus.ACTIVE
                            ? 'bg-emerald-100 text-emerald-700'
                            : sv.status === SchemaVersionStatus.DRAFT
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {sv.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-700">
                      {sv.businessKeyColumns.join(', ') || '—'}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-700">{sv.fieldCount}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-700">{sv.ruleCount}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-600">
                      {sv.changeNote ?? '—'}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-500">
                      {sv.activatedAt ? new Date(sv.activatedAt).toLocaleString() : '—'}
                    </td>
                    <td
                      className="space-x-2 py-2.5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        data-testid={`view-schema-${sv.id}`}
                        onClick={() => setSelectedSchemaId(sv.id)}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        View
                      </button>
                      {canManage && sv.status === SchemaVersionStatus.DRAFT && (
                        <button
                          type="button"
                          disabled={activateSchemaMutation.isPending}
                          data-testid={`activate-schema-${sv.id}`}
                          onClick={() => activateSchemaMutation.mutate(sv.id)}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                          Activate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {schemas.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-sm text-slate-500">
                      No schema versions created yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {selectedSchema && (
            <div
              data-testid="selected-schema-detail"
              className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Schema v{selectedSchema.versionNumber} ({selectedSchema.status})
                </h3>
                {canManage && selectedSchema.status === SchemaVersionStatus.DRAFT && (
                  <button
                    type="button"
                    data-testid="edit-draft-schema-button"
                    onClick={() => loadDraftIntoEditor(selectedSchema)}
                    className="rounded border border-indigo-300 bg-white px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    Load DRAFT into Editor
                  </button>
                )}
              </div>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {selectedSchema.fieldsDefinition.map((f) => (
                  <div
                    key={f.name}
                    className="rounded border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <span className="font-mono font-semibold text-slate-900">{f.name}</span>{' '}
                    <span className="text-slate-500">({f.dataType})</span>
                    {selectedSchema.businessKeyColumns.includes(f.name) && (
                      <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                        BK
                      </span>
                    )}
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      {f.required ? 'Required' : 'Optional'} |{' '}
                      {f.nullable ? 'Nullable' : 'Not Null'}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* SECTION 3: CREATE / EDIT DRAFT SCHEMA FORM */}
        {canManage && (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {editingDraftId ? 'Edit DRAFT Schema' : 'Create New DRAFT Schema'}
                </h2>
                <p className="text-xs text-slate-500">
                  Canonical DuckDB/Pandas column contract (CONFLICT-06)
                </p>
              </div>
              {editingDraftId && (
                <button
                  type="button"
                  data-testid="cancel-edit-draft-button"
                  onClick={() => {
                    setEditingDraftId(null);
                    setFields([emptyFieldRow()]);
                    setAttachedRuleVersions({});
                    setChangeNote('');
                  }}
                  className="rounded border border-slate-300 px-3 py-1 text-xs text-slate-600"
                >
                  Switch to New DRAFT
                </button>
              )}
            </div>

            {isBkLocked && (
              <div
                data-testid="business-key-locked-notice"
                className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-900"
              >
                <span className="font-semibold">Business Key Locked:</span> This dataset has
                historical data or locked keys. Business keys are fixed to{' '}
                <code className="font-mono font-semibold">{lockedBkColumns.join(', ')}</code>.
              </div>
            )}

            <form
              data-testid="schema-editor-form"
              onSubmit={(e) => {
                e.preventDefault();
                saveSchemaMutation.mutate();
              }}
              className="mt-4 space-y-5"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Fields Definition
                  </h3>
                  <button
                    type="button"
                    data-testid="add-schema-field-button"
                    onClick={() => setFields((prev) => [...prev, emptyFieldRow()])}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    + Add Field
                  </button>
                </div>

                {fields.map((field, idx) => {
                  const isJson = field.dataType === SchemaFieldDataType.JSON;
                  const bkChecked = isBkLocked
                    ? lockedBkColumns.includes(field.name.trim())
                    : field.isBusinessKey;

                  return (
                    <div
                      key={idx}
                      data-testid={`schema-field-row-${idx}`}
                      className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-6"
                    >
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Name</label>
                        <input
                          required
                          data-testid={`schema-field-name-${idx}`}
                          value={field.name}
                          onChange={(e) => updateField(idx, { name: e.target.value })}
                          placeholder="asset_code"
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Data Type
                        </label>
                        <select
                          data-testid={`schema-field-type-${idx}`}
                          value={field.dataType}
                          onChange={(e) =>
                            updateField(idx, { dataType: e.target.value as SchemaFieldDataType })
                          }
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        >
                          {DATA_TYPES.map((dt) => (
                            <option key={dt} value={dt}>
                              {dt}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Default Value
                        </label>
                        <input
                          data-testid={`schema-field-default-${idx}`}
                          value={field.defaultValue}
                          onChange={(e) => updateField(idx, { defaultValue: e.target.value })}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Description
                        </label>
                        <input
                          data-testid={`schema-field-description-${idx}`}
                          value={field.description}
                          onChange={(e) => updateField(idx, { description: e.target.value })}
                          className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
                        />
                      </div>
                      <div className="space-y-1.5 pt-1 text-xs text-slate-700">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            disabled={bkChecked}
                            data-testid={`schema-field-required-${idx}`}
                            checked={bkChecked ? true : field.required}
                            onChange={(e) => updateField(idx, { required: e.target.checked })}
                          />
                          <span>Required (column must exist)</span>
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            disabled={bkChecked}
                            data-testid={`schema-field-nullable-${idx}`}
                            checked={bkChecked ? false : field.nullable}
                            onChange={(e) => updateField(idx, { nullable: e.target.checked })}
                          />
                          <span>Nullable (allow null values)</span>
                        </label>
                      </div>
                      <div className="flex flex-col justify-between pt-1 text-xs">
                        <div>
                          <label className="flex items-center gap-1.5 font-medium text-slate-800">
                            <input
                              type="checkbox"
                              disabled={isJson || isBkLocked}
                              data-testid={`schema-field-bk-${idx}`}
                              checked={bkChecked}
                              onChange={(e) =>
                                updateField(idx, { isBusinessKey: e.target.checked })
                              }
                            />
                            <span>Business Key</span>
                          </label>
                          {isJson && (
                            <p className="mt-0.5 text-[11px] text-amber-700">
                              JSON fields cannot be Business Keys.
                            </p>
                          )}
                        </div>
                        {fields.length > 1 && (
                          <button
                            type="button"
                            data-testid={`remove-schema-field-${idx}`}
                            onClick={() =>
                              setFields((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="self-end text-xs text-red-600 hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeRules.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Attach Active Validation Rule Versions (max 1 per rule)
                  </h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {activeRules.map((rule) => {
                      const versions =
                        rule.versions ?? (rule.latestVersion ? [rule.latestVersion] : []);
                      return (
                        <div
                          key={rule.id}
                          className="flex items-center justify-between gap-2 rounded border border-slate-200 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-900">
                              {rule.code}
                            </span>{' '}
                            <span className="text-slate-600">{rule.name}</span>
                          </div>
                          <select
                            data-testid={`attach-rule-select-${rule.id}`}
                            value={attachedRuleVersions[rule.id] ?? ''}
                            onChange={(e) =>
                              setAttachedRuleVersions((prev) => ({
                                ...prev,
                                [rule.id]: e.target.value,
                              }))
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            <option value="">Not attached</option>
                            {versions.map((v) => (
                              <option key={v.id} value={v.id}>
                                v{v.versionNumber} ({v.severity})
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700">Change Note</label>
                <input
                  data-testid="schema-change-note"
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="Describe schema changes..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={saveSchemaMutation.isPending}
                data-testid="save-schema-button"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {saveSchemaMutation.isPending
                  ? 'Saving...'
                  : editingDraftId
                    ? 'Update DRAFT Schema'
                    : 'Create DRAFT Schema'}
              </button>
            </form>
          </section>
        )}
      </div>
    </AppShell>
  );
}
