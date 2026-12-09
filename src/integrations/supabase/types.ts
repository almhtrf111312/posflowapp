export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      account_encryption_keys: {
        Row: {
          created_at: string
          key_material: string
          key_version: number
          user_id: string
        }
        Insert: {
          created_at?: string
          key_material: string
          key_version?: number
          user_id: string
        }
        Update: {
          created_at?: string
          key_material?: string
          key_version?: number
          user_id?: string
        }
        Relationships: []
      }
      accounting_period_closures: {
        Row: {
          bad_debt_loss: number | null
          closed_by: string
          closing_timezone: string | null
          created_at: string
          fx_difference: number
          gross_profit: number
          id: string
          inventory_valuation_adjustment: number | null
          net_after_fx: number
          net_profit: number
          partner_distributions: Json
          pending_profit: number | null
          period_end: string
          period_start: string
          realized_profit: number | null
          total_cogs: number
          total_expenses: number
          total_revenue: number
          user_id: string
        }
        Insert: {
          bad_debt_loss?: number | null
          closed_by: string
          closing_timezone?: string | null
          created_at?: string
          fx_difference?: number
          gross_profit?: number
          id?: string
          inventory_valuation_adjustment?: number | null
          net_after_fx?: number
          net_profit?: number
          partner_distributions?: Json
          pending_profit?: number | null
          period_end: string
          period_start: string
          realized_profit?: number | null
          total_cogs?: number
          total_expenses?: number
          total_revenue?: number
          user_id: string
        }
        Update: {
          bad_debt_loss?: number | null
          closed_by?: string
          closing_timezone?: string | null
          created_at?: string
          fx_difference?: number
          gross_profit?: number
          id?: string
          inventory_valuation_adjustment?: number | null
          net_after_fx?: number
          net_profit?: number
          partner_distributions?: Json
          pending_profit?: number | null
          period_end?: string
          period_start?: string
          realized_profit?: number | null
          total_cogs?: number
          total_expenses?: number
          total_revenue?: number
          user_id?: string
        }
        Relationships: []
      }
      accounting_rpc_receipts: {
        Row: {
          created_at: string
          kind: string
          operation_id: string
          request: Json
          result: Json
          user_id: string
        }
        Insert: {
          created_at?: string
          kind: string
          operation_id: string
          request: Json
          result: Json
          user_id: string
        }
        Update: {
          created_at?: string
          kind?: string
          operation_id?: string
          request?: Json
          result?: Json
          user_id?: string
        }
        Relationships: []
      }
      activation_codes: {
        Row: {
          assigned_email: string | null
          assigned_user_id: string | null
          code: string
          created_at: string | null
          created_by: string | null
          current_uses: number | null
          duration_days: number
          expires_at: string | null
          id: string
          is_active: boolean | null
          license_tier: string | null
          locked_device_id: string | null
          max_cashiers: number | null
          max_uses: number | null
          note: string | null
          used_at: string | null
          used_by: string | null
        }
        Insert: {
          assigned_email?: string | null
          assigned_user_id?: string | null
          code: string
          created_at?: string | null
          created_by?: string | null
          current_uses?: number | null
          duration_days: number
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          license_tier?: string | null
          locked_device_id?: string | null
          max_cashiers?: number | null
          max_uses?: number | null
          note?: string | null
          used_at?: string | null
          used_by?: string | null
        }
        Update: {
          assigned_email?: string | null
          assigned_user_id?: string | null
          code?: string
          created_at?: string | null
          created_by?: string | null
          current_uses?: number | null
          duration_days?: number
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          license_tier?: string | null
          locked_device_id?: string | null
          max_cashiers?: number | null
          max_uses?: number | null
          note?: string | null
          used_at?: string | null
          used_by?: string | null
        }
        Relationships: []
      }
      activity_log: {
        Row: {
          action_type: string
          actor_id: string | null
          actor_name: string | null
          actor_role: string | null
          created_at: string
          description: string | null
          entity_id: string | null
          entity_name: string | null
          entity_type: string | null
          id: string
          metadata: Json | null
          user_id: string
        }
        Insert: {
          action_type: string
          actor_id?: string | null
          actor_name?: string | null
          actor_role?: string | null
          created_at?: string
          description?: string | null
          entity_id?: string | null
          entity_name?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          user_id: string
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          actor_name?: string | null
          actor_role?: string | null
          created_at?: string
          description?: string | null
          entity_id?: string | null
          entity_name?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          user_id?: string
        }
        Relationships: []
      }
      app_broadcasts: {
        Row: {
          body: string
          created_at: string
          created_by: string | null
          expires_at: string | null
          id: string
          is_active: boolean
          kind: string
          link_url: string | null
          push_sent: boolean
          target_version_code: number | null
          title: string
        }
        Insert: {
          body?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          kind?: string
          link_url?: string | null
          push_sent?: boolean
          target_version_code?: number | null
          title: string
        }
        Update: {
          body?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          is_active?: boolean
          kind?: string
          link_url?: string | null
          push_sent?: boolean
          target_version_code?: number | null
          title?: string
        }
        Relationships: []
      }
      app_licenses: {
        Row: {
          activated_at: string | null
          activation_code_id: string | null
          allow_multi_device: boolean | null
          bound_device_id: string | null
          created_at: string | null
          current_cashiers: number | null
          device_bound_at: string | null
          device_id: string | null
          device_reset_count: number | null
          expires_at: string
          id: string
          is_revoked: boolean | null
          is_trial: boolean | null
          last_device_reset_at: string | null
          last_lease_issued_at: string | null
          last_reset_at: string | null
          license_key: string | null
          license_tier: string | null
          max_cashiers: number | null
          max_offline_days: number | null
          max_offline_invoices: number | null
          max_products: number | null
          offline_lease_secret: string | null
          plan_audience: string | null
          plan_id: string | null
          plan_name: string | null
          revoked_at: string | null
          revoked_reason: string | null
          total_days: number | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          activated_at?: string | null
          activation_code_id?: string | null
          allow_multi_device?: boolean | null
          bound_device_id?: string | null
          created_at?: string | null
          current_cashiers?: number | null
          device_bound_at?: string | null
          device_id?: string | null
          device_reset_count?: number | null
          expires_at: string
          id?: string
          is_revoked?: boolean | null
          is_trial?: boolean | null
          last_device_reset_at?: string | null
          last_lease_issued_at?: string | null
          last_reset_at?: string | null
          license_key?: string | null
          license_tier?: string | null
          max_cashiers?: number | null
          max_offline_days?: number | null
          max_offline_invoices?: number | null
          max_products?: number | null
          offline_lease_secret?: string | null
          plan_audience?: string | null
          plan_id?: string | null
          plan_name?: string | null
          revoked_at?: string | null
          revoked_reason?: string | null
          total_days?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          activated_at?: string | null
          activation_code_id?: string | null
          allow_multi_device?: boolean | null
          bound_device_id?: string | null
          created_at?: string | null
          current_cashiers?: number | null
          device_bound_at?: string | null
          device_id?: string | null
          device_reset_count?: number | null
          expires_at?: string
          id?: string
          is_revoked?: boolean | null
          is_trial?: boolean | null
          last_device_reset_at?: string | null
          last_lease_issued_at?: string | null
          last_reset_at?: string | null
          license_key?: string | null
          license_tier?: string | null
          max_cashiers?: number | null
          max_offline_days?: number | null
          max_offline_invoices?: number | null
          max_products?: number | null
          offline_lease_secret?: string | null
          plan_audience?: string | null
          plan_id?: string | null
          plan_name?: string | null
          revoked_at?: string | null
          revoked_reason?: string | null
          total_days?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_licenses_activation_code_id_fkey"
            columns: ["activation_code_id"]
            isOneToOne: false
            referencedRelation: "activation_codes"
            referencedColumns: ["id"]
          },
        ]
      }
      app_settings: {
        Row: {
          created_at: string | null
          id: string
          key: string
          updated_at: string | null
          value: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          key: string
          updated_at?: string | null
          value?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          key?: string
          updated_at?: string | null
          value?: string | null
        }
        Relationships: []
      }
      auth_recovery_codes: {
        Row: {
          attempts: number | null
          code_hash: string
          created_at: string
          expires_at: string
          id: string
          user_id: string
        }
        Insert: {
          attempts?: number | null
          code_hash: string
          created_at?: string
          expires_at: string
          id?: string
          user_id: string
        }
        Update: {
          attempts?: number | null
          code_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      banned_devices: {
        Row: {
          banned_at: string
          banned_by: string | null
          banned_email: string | null
          banned_user_id: string | null
          device_id: string
          reason: string | null
          revoked_license: boolean
        }
        Insert: {
          banned_at?: string
          banned_by?: string | null
          banned_email?: string | null
          banned_user_id?: string | null
          device_id: string
          reason?: string | null
          revoked_license?: boolean
        }
        Update: {
          banned_at?: string
          banned_by?: string | null
          banned_email?: string | null
          banned_user_id?: string | null
          device_id?: string
          reason?: string | null
          revoked_license?: boolean
        }
        Relationships: []
      }
      book_loans: {
        Row: {
          created_at: string | null
          due_date: string
          id: string
          late_fee: number | null
          loan_date: string | null
          member_id: string
          notes: string | null
          product_id: string
          return_date: string | null
          status: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          due_date: string
          id?: string
          late_fee?: number | null
          loan_date?: string | null
          member_id: string
          notes?: string | null
          product_id: string
          return_date?: string | null
          status?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          due_date?: string
          id?: string
          late_fee?: number | null
          loan_date?: string | null
          member_id?: string
          notes?: string | null
          product_id?: string
          return_date?: string | null
          status?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_loans_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "library_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_loans_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      boss_push_tokens: {
        Row: {
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      broadcast_reads: {
        Row: {
          broadcast_id: string
          read_at: string
          user_id: string
        }
        Insert: {
          broadcast_id: string
          read_at?: string
          user_id: string
        }
        Update: {
          broadcast_id?: string
          read_at?: string
          user_id?: string
        }
        Relationships: []
      }
      cash_shifts: {
        Row: {
          actual_balance: number | null
          cashier_id: string | null
          cashier_name: string | null
          closed_at: string | null
          created_at: string
          currency_counts: Json | null
          expected_balance: number
          id: string
          notes: string | null
          opened_at: string
          opening_balance: number
          opening_by_currency: Json | null
          opening_exchange_rates: Json | null
          reconciliation_status: string
          updated_at: string
          user_id: string
          variance: number | null
          variance_decision: string
          variance_note: string | null
          variance_reason: string | null
          variance_resolved_at: string | null
          variance_resolved_by: string | null
        }
        Insert: {
          actual_balance?: number | null
          cashier_id?: string | null
          cashier_name?: string | null
          closed_at?: string | null
          created_at?: string
          currency_counts?: Json | null
          expected_balance?: number
          id?: string
          notes?: string | null
          opened_at?: string
          opening_balance?: number
          opening_by_currency?: Json | null
          opening_exchange_rates?: Json | null
          reconciliation_status?: string
          updated_at?: string
          user_id: string
          variance?: number | null
          variance_decision?: string
          variance_note?: string | null
          variance_reason?: string | null
          variance_resolved_at?: string | null
          variance_resolved_by?: string | null
        }
        Update: {
          actual_balance?: number | null
          cashier_id?: string | null
          cashier_name?: string | null
          closed_at?: string | null
          created_at?: string
          currency_counts?: Json | null
          expected_balance?: number
          id?: string
          notes?: string | null
          opened_at?: string
          opening_balance?: number
          opening_by_currency?: Json | null
          opening_exchange_rates?: Json | null
          reconciliation_status?: string
          updated_at?: string
          user_id?: string
          variance?: number | null
          variance_decision?: string
          variance_note?: string | null
          variance_reason?: string | null
          variance_resolved_at?: string | null
          variance_resolved_by?: string | null
        }
        Relationships: []
      }
      categories: {
        Row: {
          created_at: string | null
          id: string
          name: string
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          name: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          name?: string
          user_id?: string
        }
        Relationships: []
      }
      client_versions: {
        Row: {
          last_seen_at: string
          platform: string | null
          user_id: string
          version_code: number
          version_name: string
        }
        Insert: {
          last_seen_at?: string
          platform?: string | null
          user_id: string
          version_code?: number
          version_name: string
        }
        Update: {
          last_seen_at?: string
          platform?: string | null
          user_id?: string
          version_code?: number
          version_name?: string
        }
        Relationships: []
      }
      customer_credit_ledger: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          customer_id: string
          debt_id: string | null
          entry_type: string
          id: string
          invoice_number: string | null
          operation_id: string | null
          reason: string | null
          shift_id: string | null
          user_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          customer_id: string
          debt_id?: string | null
          entry_type: string
          id?: string
          invoice_number?: string | null
          operation_id?: string | null
          reason?: string | null
          shift_id?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          customer_id?: string
          debt_id?: string | null
          entry_type?: string
          id?: string
          invoice_number?: string | null
          operation_id?: string | null
          reason?: string | null
          shift_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_credit_ledger_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customer_credit_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "customer_credit_ledger_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          address: string | null
          cashier_id: string | null
          created_at: string | null
          credit_limit: number | null
          email: string | null
          id: string
          invoice_count: number | null
          last_purchase: string | null
          name: string
          phone: string | null
          total_debt: number | null
          total_purchases: number | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          address?: string | null
          cashier_id?: string | null
          created_at?: string | null
          credit_limit?: number | null
          email?: string | null
          id?: string
          invoice_count?: number | null
          last_purchase?: string | null
          name: string
          phone?: string | null
          total_debt?: number | null
          total_purchases?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          address?: string | null
          cashier_id?: string | null
          created_at?: string | null
          credit_limit?: number | null
          email?: string | null
          id?: string
          invoice_count?: number | null
          last_purchase?: string | null
          name?: string
          phone?: string | null
          total_debt?: number | null
          total_purchases?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      debt_payments: {
        Row: {
          amount: number
          created_at: string
          currency: string
          currency_amount: number | null
          debt_id: string
          exchange_rate: number
          fx_credit_rate: number | null
          fx_difference_usd: number
          id: string
          operation_id: string
          paid_by: string | null
          payment_method: string
          rounding_adjustment: number
          settled_amount: number | null
          shift_id: string | null
          user_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          currency?: string
          currency_amount?: number | null
          debt_id: string
          exchange_rate?: number
          fx_credit_rate?: number | null
          fx_difference_usd?: number
          id?: string
          operation_id: string
          paid_by?: string | null
          payment_method?: string
          rounding_adjustment?: number
          settled_amount?: number | null
          shift_id?: string | null
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          currency_amount?: number | null
          debt_id?: string
          exchange_rate?: number
          fx_credit_rate?: number | null
          fx_difference_usd?: number
          id?: string
          operation_id?: string
          paid_by?: string | null
          payment_method?: string
          rounding_adjustment?: number
          settled_amount?: number | null
          shift_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "debt_payments_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "cash_shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      debt_writeoffs: {
        Row: {
          amount: number
          capital_impact: number | null
          created_at: string
          customer_name: string | null
          debt_id: string
          id: string
          loss_amount: number | null
          notes: string | null
          partner_impact: Json | null
          pending_profit_cancelled: number | null
          reason: string | null
          user_id: string
          written_off_at: string
          written_off_by: string | null
        }
        Insert: {
          amount?: number
          capital_impact?: number | null
          created_at?: string
          customer_name?: string | null
          debt_id: string
          id?: string
          loss_amount?: number | null
          notes?: string | null
          partner_impact?: Json | null
          pending_profit_cancelled?: number | null
          reason?: string | null
          user_id: string
          written_off_at?: string
          written_off_by?: string | null
        }
        Update: {
          amount?: number
          capital_impact?: number | null
          created_at?: string
          customer_name?: string | null
          debt_id?: string
          id?: string
          loss_amount?: number | null
          notes?: string | null
          partner_impact?: Json | null
          pending_profit_cancelled?: number | null
          reason?: string | null
          user_id?: string
          written_off_at?: string
          written_off_by?: string | null
        }
        Relationships: []
      }
      debts: {
        Row: {
          cashier_id: string | null
          created_at: string | null
          customer_id: string | null
          customer_name: string
          customer_phone: string | null
          due_date: string | null
          id: string
          invoice_id: string | null
          is_cash_debt: boolean | null
          notes: string | null
          remaining_debt: number | null
          status: string | null
          total_debt: number | null
          total_paid: number | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          cashier_id?: string | null
          created_at?: string | null
          customer_id?: string | null
          customer_name: string
          customer_phone?: string | null
          due_date?: string | null
          id?: string
          invoice_id?: string | null
          is_cash_debt?: boolean | null
          notes?: string | null
          remaining_debt?: number | null
          status?: string | null
          total_debt?: number | null
          total_paid?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          cashier_id?: string | null
          created_at?: string | null
          customer_id?: string | null
          customer_name?: string
          customer_phone?: string | null
          due_date?: string | null
          id?: string
          invoice_id?: string | null
          is_cash_debt?: boolean | null
          notes?: string | null
          remaining_debt?: number | null
          status?: string | null
          total_debt?: number | null
          total_paid?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "debts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customer_credit_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "debts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      error_logs: {
        Row: {
          component_stack: string | null
          created_at: string
          device_language: string | null
          error_message: string
          error_stack: string | null
          error_type: string | null
          extra_context: Json | null
          id: string
          is_resolved: boolean | null
          occurred_at: string
          page_url: string | null
          platform: string | null
          screen_resolution: string | null
          timezone: string | null
          user_agent: string | null
          user_email: string | null
          user_id: string | null
          was_online: boolean | null
          was_queued_offline: boolean | null
        }
        Insert: {
          component_stack?: string | null
          created_at?: string
          device_language?: string | null
          error_message: string
          error_stack?: string | null
          error_type?: string | null
          extra_context?: Json | null
          id?: string
          is_resolved?: boolean | null
          occurred_at?: string
          page_url?: string | null
          platform?: string | null
          screen_resolution?: string | null
          timezone?: string | null
          user_agent?: string | null
          user_email?: string | null
          user_id?: string | null
          was_online?: boolean | null
          was_queued_offline?: boolean | null
        }
        Update: {
          component_stack?: string | null
          created_at?: string
          device_language?: string | null
          error_message?: string
          error_stack?: string | null
          error_type?: string | null
          extra_context?: Json | null
          id?: string
          is_resolved?: boolean | null
          occurred_at?: string
          page_url?: string | null
          platform?: string | null
          screen_resolution?: string | null
          timezone?: string | null
          user_agent?: string | null
          user_email?: string | null
          user_id?: string | null
          was_online?: boolean | null
          was_queued_offline?: boolean | null
        }
        Relationships: []
      }
      expenses: {
        Row: {
          amount: number | null
          cashier_id: string | null
          created_at: string | null
          date: string | null
          description: string | null
          distributions: Json | null
          exchange_rate: number | null
          expense_type: string
          id: string
          is_reversed: boolean
          notes: string | null
          original_amount: number | null
          original_currency: string | null
          reversal_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          reversed_reason: string | null
          status: string | null
          user_id: string
        }
        Insert: {
          amount?: number | null
          cashier_id?: string | null
          created_at?: string | null
          date?: string | null
          description?: string | null
          distributions?: Json | null
          exchange_rate?: number | null
          expense_type: string
          id?: string
          is_reversed?: boolean
          notes?: string | null
          original_amount?: number | null
          original_currency?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          status?: string | null
          user_id: string
        }
        Update: {
          amount?: number | null
          cashier_id?: string | null
          created_at?: string | null
          date?: string | null
          description?: string | null
          distributions?: Json | null
          exchange_rate?: number | null
          expense_type?: string
          id?: string
          is_reversed?: boolean
          notes?: string | null
          original_amount?: number | null
          original_currency?: string | null
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          reversed_reason?: string | null
          status?: string | null
          user_id?: string
        }
        Relationships: []
      }
      inventory_valuation_adjustments: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          product_id: string
          source_id: string
          source_type: string
          user_id: string
          variance_usd: number
        }
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          product_id: string
          source_id: string
          source_type: string
          user_id: string
          variance_usd: number
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          product_id?: string
          source_id?: string
          source_type?: string
          user_id?: string
          variance_usd?: number
        }
        Relationships: []
      }
      invoice_accounting_cutover: {
        Row: {
          installed_at: string
          singleton: boolean
        }
        Insert: {
          installed_at?: string
          singleton?: boolean
        }
        Update: {
          installed_at?: string
          singleton?: boolean
        }
        Relationships: []
      }
      invoice_accounting_events: {
        Row: {
          cogs: number
          cogs_delta: number
          id: number
          invoice_id: string
          is_opening: boolean
          net_revenue: number
          pending_profit: number
          posted_at: string
          realized_delta: number
          realized_profit: number
          revenue_delta: number
          txid: number
          user_id: string
        }
        Insert: {
          cogs: number
          cogs_delta: number
          id?: never
          invoice_id: string
          is_opening?: boolean
          net_revenue: number
          pending_profit: number
          posted_at: string
          realized_delta: number
          realized_profit: number
          revenue_delta: number
          txid: number
          user_id: string
        }
        Update: {
          cogs?: number
          cogs_delta?: number
          id?: never
          invoice_id?: string
          is_opening?: boolean
          net_revenue?: number
          pending_profit?: number
          posted_at?: string
          realized_delta?: number
          realized_profit?: number
          revenue_delta?: number
          txid?: number
          user_id?: string
        }
        Relationships: []
      }
      invoice_items: {
        Row: {
          amount_original: number | null
          amount_usd: number | null
          category_snapshot: string | null
          conversion_factor: number
          cost_price: number | null
          currency: string | null
          exchange_rate: number | null
          id: string
          invoice_id: string | null
          product_id: string | null
          product_name: string
          profit: number | null
          quantity: number | null
          stock_warehouse_id: string | null
          unit: string | null
          unit_price: number | null
          variant_id: string | null
          variant_name: string | null
          warranty_until: string | null
        }
        Insert: {
          amount_original?: number | null
          amount_usd?: number | null
          category_snapshot?: string | null
          conversion_factor?: number
          cost_price?: number | null
          currency?: string | null
          exchange_rate?: number | null
          id?: string
          invoice_id?: string | null
          product_id?: string | null
          product_name: string
          profit?: number | null
          quantity?: number | null
          stock_warehouse_id?: string | null
          unit?: string | null
          unit_price?: number | null
          variant_id?: string | null
          variant_name?: string | null
          warranty_until?: string | null
        }
        Update: {
          amount_original?: number | null
          amount_usd?: number | null
          category_snapshot?: string | null
          conversion_factor?: number
          cost_price?: number | null
          currency?: string | null
          exchange_rate?: number | null
          id?: string
          invoice_id?: string | null
          product_id?: string | null
          product_name?: string
          profit?: number | null
          quantity?: number | null
          stock_warehouse_id?: string | null
          unit?: string | null
          unit_price?: number | null
          variant_id?: string | null
          variant_name?: string | null
          warranty_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "_invoice_accounting_state"
            referencedColumns: ["invoice_id"]
          },
          {
            foreignKeyName: "invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoice_items_stock_warehouse_id_fkey"
            columns: ["stock_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_sequences: {
        Row: {
          last_number: number
          updated_at: string
          user_id: string
        }
        Insert: {
          last_number?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          last_number?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      invoices: {
        Row: {
          cashier_id: string | null
          cashier_name: string | null
          created_at: string | null
          currency: string | null
          currency_code: string | null
          currency_symbol: string | null
          customer_id: string | null
          customer_name: string | null
          customer_phone: string | null
          date: string
          debt_paid: number | null
          debt_remaining: number | null
          discount: number | null
          discount_percentage: number | null
          exchange_rate: number | null
          id: string
          invoice_number: string
          invoice_sequence: number | null
          invoice_type: string | null
          notes: string | null
          operation_id: string | null
          paid_at_sale: number | null
          payment_method: string
          payment_type: string | null
          profit: number | null
          settlement_diff_usd: number
          settlement_kind: string
          status: string | null
          subtotal: number | null
          tax_amount: number | null
          tax_inclusive: boolean
          tax_mode: string | null
          tax_rate: number | null
          time: string
          total: number | null
          total_in_currency: number | null
          updated_at: string | null
          user_id: string
          warehouse_id: string | null
        }
        Insert: {
          cashier_id?: string | null
          cashier_name?: string | null
          created_at?: string | null
          currency?: string | null
          currency_code?: string | null
          currency_symbol?: string | null
          customer_id?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          date?: string
          debt_paid?: number | null
          debt_remaining?: number | null
          discount?: number | null
          discount_percentage?: number | null
          exchange_rate?: number | null
          id?: string
          invoice_number: string
          invoice_sequence?: number | null
          invoice_type?: string | null
          notes?: string | null
          operation_id?: string | null
          paid_at_sale?: number | null
          payment_method?: string
          payment_type?: string | null
          profit?: number | null
          settlement_diff_usd?: number
          settlement_kind?: string
          status?: string | null
          subtotal?: number | null
          tax_amount?: number | null
          tax_inclusive?: boolean
          tax_mode?: string | null
          tax_rate?: number | null
          time?: string
          total?: number | null
          total_in_currency?: number | null
          updated_at?: string | null
          user_id: string
          warehouse_id?: string | null
        }
        Update: {
          cashier_id?: string | null
          cashier_name?: string | null
          created_at?: string | null
          currency?: string | null
          currency_code?: string | null
          currency_symbol?: string | null
          customer_id?: string | null
          customer_name?: string | null
          customer_phone?: string | null
          date?: string
          debt_paid?: number | null
          debt_remaining?: number | null
          discount?: number | null
          discount_percentage?: number | null
          exchange_rate?: number | null
          id?: string
          invoice_number?: string
          invoice_sequence?: number | null
          invoice_type?: string | null
          notes?: string | null
          operation_id?: string | null
          paid_at_sale?: number | null
          payment_method?: string
          payment_type?: string | null
          profit?: number | null
          settlement_diff_usd?: number
          settlement_kind?: string
          status?: string | null
          subtotal?: number | null
          tax_amount?: number | null
          tax_inclusive?: boolean
          tax_mode?: string | null
          tax_rate?: number | null
          time?: string
          total?: number | null
          total_in_currency?: number | null
          updated_at?: string | null
          user_id?: string
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      library_members: {
        Row: {
          created_at: string | null
          email: string | null
          id: string
          late_fees: number | null
          membership_status: string | null
          name: string
          notes: string | null
          phone: string | null
          registration_date: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          email?: string | null
          id?: string
          late_fees?: number | null
          membership_status?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          registration_date?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          email?: string | null
          id?: string
          late_fees?: number | null
          membership_status?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          registration_date?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      maintenance_services: {
        Row: {
          created_at: string | null
          customer_name: string
          customer_phone: string | null
          description: string | null
          id: string
          parts_cost: number | null
          payment_type: string | null
          profit: number | null
          service_price: number | null
          status: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          customer_name: string
          customer_phone?: string | null
          description?: string | null
          id?: string
          parts_cost?: number | null
          payment_type?: string | null
          profit?: number | null
          service_price?: number | null
          status?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          customer_name?: string
          customer_phone?: string | null
          description?: string | null
          id?: string
          parts_cost?: number | null
          payment_type?: string | null
          profit?: number | null
          service_price?: number | null
          status?: string | null
          user_id?: string
        }
        Relationships: []
      }
      partner_ledger_entries: {
        Row: {
          actor: string | null
          created_at: string
          d_confirmed_profit: number
          d_current_balance: number
          d_current_capital: number
          d_pending_profit: number
          d_total_profit_earned: number
          d_total_withdrawn: number
          entry_type: string
          id: string
          partner_id: string
          reference: string | null
          source: string | null
          txid: number | null
          user_id: string
        }
        Insert: {
          actor?: string | null
          created_at?: string
          d_confirmed_profit?: number
          d_current_balance?: number
          d_current_capital?: number
          d_pending_profit?: number
          d_total_profit_earned?: number
          d_total_withdrawn?: number
          entry_type: string
          id?: string
          partner_id: string
          reference?: string | null
          source?: string | null
          txid?: number | null
          user_id: string
        }
        Update: {
          actor?: string | null
          created_at?: string
          d_confirmed_profit?: number
          d_current_balance?: number
          d_current_capital?: number
          d_pending_profit?: number
          d_total_profit_earned?: number
          d_total_withdrawn?: number
          entry_type?: string
          id?: string
          partner_id?: string
          reference?: string | null
          source?: string | null
          txid?: number | null
          user_id?: string
        }
        Relationships: []
      }
      partners: {
        Row: {
          access_all: boolean | null
          capital_history: Json | null
          category_shares: Json | null
          confirmed_profit: number | null
          created_at: string | null
          current_balance: number | null
          current_capital: number | null
          email: string | null
          expense_history: Json | null
          expense_share_percentage: number | null
          id: string
          initial_capital: number | null
          joined_date: string | null
          name: string
          pending_profit: number | null
          pending_profit_details: Json | null
          phone: string | null
          profit_history: Json | null
          share_percentage: number | null
          total_profit_earned: number | null
          total_withdrawn: number | null
          updated_at: string | null
          user_id: string
          withdrawal_history: Json | null
        }
        Insert: {
          access_all?: boolean | null
          capital_history?: Json | null
          category_shares?: Json | null
          confirmed_profit?: number | null
          created_at?: string | null
          current_balance?: number | null
          current_capital?: number | null
          email?: string | null
          expense_history?: Json | null
          expense_share_percentage?: number | null
          id?: string
          initial_capital?: number | null
          joined_date?: string | null
          name: string
          pending_profit?: number | null
          pending_profit_details?: Json | null
          phone?: string | null
          profit_history?: Json | null
          share_percentage?: number | null
          total_profit_earned?: number | null
          total_withdrawn?: number | null
          updated_at?: string | null
          user_id: string
          withdrawal_history?: Json | null
        }
        Update: {
          access_all?: boolean | null
          capital_history?: Json | null
          category_shares?: Json | null
          confirmed_profit?: number | null
          created_at?: string | null
          current_balance?: number | null
          current_capital?: number | null
          email?: string | null
          expense_history?: Json | null
          expense_share_percentage?: number | null
          id?: string
          initial_capital?: number | null
          joined_date?: string | null
          name?: string
          pending_profit?: number | null
          pending_profit_details?: Json | null
          phone?: string | null
          profit_history?: Json | null
          share_percentage?: number | null
          total_profit_earned?: number | null
          total_withdrawn?: number | null
          updated_at?: string | null
          user_id?: string
          withdrawal_history?: Json | null
        }
        Relationships: []
      }
      payment_methods: {
        Row: {
          account_number: string | null
          badge: string | null
          button_label: string | null
          created_at: string
          enabled: boolean
          holder_name: string | null
          id: string
          instructions: string | null
          link_label: string | null
          link_url: string | null
          logo_path: string | null
          name: string
          qr_image_path: string | null
          qr_image_url: string | null
          sort_order: number
          updated_at: string
        }
        Insert: {
          account_number?: string | null
          badge?: string | null
          button_label?: string | null
          created_at?: string
          enabled?: boolean
          holder_name?: string | null
          id?: string
          instructions?: string | null
          link_label?: string | null
          link_url?: string | null
          logo_path?: string | null
          name: string
          qr_image_path?: string | null
          qr_image_url?: string | null
          sort_order?: number
          updated_at?: string
        }
        Update: {
          account_number?: string | null
          badge?: string | null
          button_label?: string | null
          created_at?: string
          enabled?: boolean
          holder_name?: string | null
          id?: string
          instructions?: string | null
          link_label?: string | null
          link_url?: string | null
          logo_path?: string | null
          name?: string
          qr_image_path?: string | null
          qr_image_url?: string | null
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      phone_transfer_requests: {
        Row: {
          attempts: number | null
          code_hash: string
          created_at: string
          expires_at: string
          id: string
          phone: string
          source_user_id: string
          target_user_id: string
        }
        Insert: {
          attempts?: number | null
          code_hash: string
          created_at?: string
          expires_at: string
          id?: string
          phone: string
          source_user_id: string
          target_user_id: string
        }
        Update: {
          attempts?: number | null
          code_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          phone?: string
          source_user_id?: string
          target_user_id?: string
        }
        Relationships: []
      }
      product_serial_events: {
        Row: {
          actor: string | null
          created_at: string
          event: string
          id: string
          ref: string | null
          serial_id: string
          user_id: string
        }
        Insert: {
          actor?: string | null
          created_at?: string
          event: string
          id?: string
          ref?: string | null
          serial_id: string
          user_id: string
        }
        Update: {
          actor?: string | null
          created_at?: string
          event?: string
          id?: string
          ref?: string | null
          serial_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_serial_events_serial_id_fkey"
            columns: ["serial_id"]
            isOneToOne: false
            referencedRelation: "product_serials"
            referencedColumns: ["id"]
          },
        ]
      }
      product_serials: {
        Row: {
          cost_price: number | null
          created_at: string
          customer_name: string | null
          id: string
          product_id: string
          purchase_invoice_id: string | null
          serial: string
          sold_at: string | null
          sold_invoice_id: string | null
          sold_invoice_number: string | null
          status: string
          updated_at: string
          user_id: string
          warranty_until: string | null
        }
        Insert: {
          cost_price?: number | null
          created_at?: string
          customer_name?: string | null
          id?: string
          product_id: string
          purchase_invoice_id?: string | null
          serial: string
          sold_at?: string | null
          sold_invoice_id?: string | null
          sold_invoice_number?: string | null
          status?: string
          updated_at?: string
          user_id: string
          warranty_until?: string | null
        }
        Update: {
          cost_price?: number | null
          created_at?: string
          customer_name?: string | null
          id?: string
          product_id?: string
          purchase_invoice_id?: string | null
          serial?: string
          sold_at?: string | null
          sold_invoice_id?: string | null
          sold_invoice_number?: string | null
          status?: string
          updated_at?: string
          user_id?: string
          warranty_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_serials_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          archived: boolean | null
          author: string | null
          barcode: string | null
          barcode2: string | null
          barcode3: string | null
          batch_number: string | null
          bulk_cost_price: number | null
          bulk_sale_price: number | null
          bulk_unit: string | null
          category: string | null
          color: string | null
          conversion_factor: number | null
          cost_price: number | null
          created_at: string | null
          custom_fields: Json | null
          description: string | null
          expiry_date: string | null
          fabric_type: string | null
          id: string
          image_url: string | null
          labor_cost: number | null
          location: string | null
          min_stock_level: number | null
          name: string
          notes: string | null
          order_notes: string | null
          publisher: string | null
          purchase_history: Json | null
          quantity: number | null
          sale_price: number | null
          serial_number: string | null
          size: string | null
          small_unit: string | null
          supplier: string | null
          table_number: string | null
          track_by_unit: string | null
          track_serials: boolean
          unit: string | null
          updated_at: string | null
          user_id: string
          variant_label: string | null
          warranty_months: number | null
          weight: string | null
          wholesale_price: number | null
        }
        Insert: {
          archived?: boolean | null
          author?: string | null
          barcode?: string | null
          barcode2?: string | null
          barcode3?: string | null
          batch_number?: string | null
          bulk_cost_price?: number | null
          bulk_sale_price?: number | null
          bulk_unit?: string | null
          category?: string | null
          color?: string | null
          conversion_factor?: number | null
          cost_price?: number | null
          created_at?: string | null
          custom_fields?: Json | null
          description?: string | null
          expiry_date?: string | null
          fabric_type?: string | null
          id?: string
          image_url?: string | null
          labor_cost?: number | null
          location?: string | null
          min_stock_level?: number | null
          name: string
          notes?: string | null
          order_notes?: string | null
          publisher?: string | null
          purchase_history?: Json | null
          quantity?: number | null
          sale_price?: number | null
          serial_number?: string | null
          size?: string | null
          small_unit?: string | null
          supplier?: string | null
          table_number?: string | null
          track_by_unit?: string | null
          track_serials?: boolean
          unit?: string | null
          updated_at?: string | null
          user_id: string
          variant_label?: string | null
          warranty_months?: number | null
          weight?: string | null
          wholesale_price?: number | null
        }
        Update: {
          archived?: boolean | null
          author?: string | null
          barcode?: string | null
          barcode2?: string | null
          barcode3?: string | null
          batch_number?: string | null
          bulk_cost_price?: number | null
          bulk_sale_price?: number | null
          bulk_unit?: string | null
          category?: string | null
          color?: string | null
          conversion_factor?: number | null
          cost_price?: number | null
          created_at?: string | null
          custom_fields?: Json | null
          description?: string | null
          expiry_date?: string | null
          fabric_type?: string | null
          id?: string
          image_url?: string | null
          labor_cost?: number | null
          location?: string | null
          min_stock_level?: number | null
          name?: string
          notes?: string | null
          order_notes?: string | null
          publisher?: string | null
          purchase_history?: Json | null
          quantity?: number | null
          sale_price?: number | null
          serial_number?: string | null
          size?: string | null
          small_unit?: string | null
          supplier?: string | null
          table_number?: string | null
          track_by_unit?: string | null
          track_serials?: boolean
          unit?: string | null
          updated_at?: string | null
          user_id?: string
          variant_label?: string | null
          warranty_months?: number | null
          weight?: string | null
          wholesale_price?: number | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          allowed_pages: Json | null
          avatar_url: string | null
          created_at: string
          full_name: string | null
          id: string
          phone: string | null
          pin_hash: string | null
          preferred_language: string | null
          telegram_chat_id: number | null
          telegram_linked_at: string | null
          telegram_username: string | null
          updated_at: string
          user_id: string
          user_type: string | null
        }
        Insert: {
          allowed_pages?: Json | null
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          pin_hash?: string | null
          preferred_language?: string | null
          telegram_chat_id?: number | null
          telegram_linked_at?: string | null
          telegram_username?: string | null
          updated_at?: string
          user_id: string
          user_type?: string | null
        }
        Update: {
          allowed_pages?: Json | null
          avatar_url?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          phone?: string | null
          pin_hash?: string | null
          preferred_language?: string | null
          telegram_chat_id?: number | null
          telegram_linked_at?: string | null
          telegram_username?: string | null
          updated_at?: string
          user_id?: string
          user_type?: string | null
        }
        Relationships: []
      }
      profit_records: {
        Row: {
          cogs: number
          created_at: string
          currency: string | null
          gross_profit: number
          id: string
          invoice_id: string
          is_reversed: boolean
          recorded_at: string
          revenue: number
          reversed_at: string | null
          user_id: string
        }
        Insert: {
          cogs?: number
          created_at?: string
          currency?: string | null
          gross_profit?: number
          id?: string
          invoice_id: string
          is_reversed?: boolean
          recorded_at?: string
          revenue?: number
          reversed_at?: string | null
          user_id: string
        }
        Update: {
          cogs?: number
          created_at?: string
          currency?: string | null
          gross_profit?: number
          id?: string
          invoice_id?: string
          is_reversed?: boolean
          recorded_at?: string
          revenue?: number
          reversed_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      purchase_audit_logs: {
        Row: {
          actor_id: string | null
          after_state: Json
          before_state: Json
          created_at: string | null
          id: string
          new_invoice_id: string | null
          operation_id: string
          original_invoice_id: string
          reason: string | null
          user_id: string
        }
        Insert: {
          actor_id?: string | null
          after_state: Json
          before_state: Json
          created_at?: string | null
          id?: string
          new_invoice_id?: string | null
          operation_id: string
          original_invoice_id: string
          reason?: string | null
          user_id: string
        }
        Update: {
          actor_id?: string | null
          after_state?: Json
          before_state?: Json
          created_at?: string | null
          id?: string
          new_invoice_id?: string | null
          operation_id?: string
          original_invoice_id?: string
          reason?: string | null
          user_id?: string
        }
        Relationships: []
      }
      purchase_invoice_items: {
        Row: {
          barcode: string | null
          category: string | null
          cost_price: number
          cost_price_before: number | null
          created_at: string | null
          id: string
          invoice_id: string
          product_id: string | null
          product_name: string
          quantity: number
          sale_price: number | null
          serials: string[] | null
          total_cost: number
        }
        Insert: {
          barcode?: string | null
          category?: string | null
          cost_price?: number
          cost_price_before?: number | null
          created_at?: string | null
          id?: string
          invoice_id: string
          product_id?: string | null
          product_name: string
          quantity?: number
          sale_price?: number | null
          serials?: string[] | null
          total_cost?: number
        }
        Update: {
          barcode?: string | null
          category?: string | null
          cost_price?: number
          cost_price_before?: number | null
          created_at?: string | null
          id?: string
          invoice_id?: string
          product_id?: string | null
          product_name?: string
          quantity?: number
          sale_price?: number | null
          serials?: string[] | null
          total_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_invoice_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "purchase_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_invoice_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_invoices: {
        Row: {
          actual_grand_total: number | null
          actual_items_count: number | null
          actual_total_quantity: number | null
          amount_paid: number
          created_at: string | null
          edit_reason: string | null
          expected_grand_total: number
          expected_items_count: number
          expected_total_quantity: number
          finalized_at: string | null
          id: string
          image_url: string | null
          invoice_date: string
          invoice_number: string
          notes: string | null
          operation_id: string | null
          paid_currency: string | null
          paid_currency_amount: number | null
          paid_from: string | null
          paid_rate: number | null
          paid_shift_id: string | null
          payment_method: string | null
          payment_status: string | null
          replaced_by: string | null
          status: string | null
          supplier_company: string | null
          supplier_credit: number
          supplier_id: string | null
          supplier_name: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          actual_grand_total?: number | null
          actual_items_count?: number | null
          actual_total_quantity?: number | null
          amount_paid?: number
          created_at?: string | null
          edit_reason?: string | null
          expected_grand_total?: number
          expected_items_count?: number
          expected_total_quantity?: number
          finalized_at?: string | null
          id?: string
          image_url?: string | null
          invoice_date?: string
          invoice_number: string
          notes?: string | null
          operation_id?: string | null
          paid_currency?: string | null
          paid_currency_amount?: number | null
          paid_from?: string | null
          paid_rate?: number | null
          paid_shift_id?: string | null
          payment_method?: string | null
          payment_status?: string | null
          replaced_by?: string | null
          status?: string | null
          supplier_company?: string | null
          supplier_credit?: number
          supplier_id?: string | null
          supplier_name: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          actual_grand_total?: number | null
          actual_items_count?: number | null
          actual_total_quantity?: number | null
          amount_paid?: number
          created_at?: string | null
          edit_reason?: string | null
          expected_grand_total?: number
          expected_items_count?: number
          expected_total_quantity?: number
          finalized_at?: string | null
          id?: string
          image_url?: string | null
          invoice_date?: string
          invoice_number?: string
          notes?: string | null
          operation_id?: string | null
          paid_currency?: string | null
          paid_currency_amount?: number | null
          paid_from?: string | null
          paid_rate?: number | null
          paid_shift_id?: string | null
          payment_method?: string | null
          payment_status?: string | null
          replaced_by?: string | null
          status?: string | null
          supplier_company?: string | null
          supplier_credit?: number
          supplier_id?: string | null
          supplier_name?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_invoices_replaced_by_fkey"
            columns: ["replaced_by"]
            isOneToOne: false
            referencedRelation: "purchase_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_invoices_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_balances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_invoices_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_return_items: {
        Row: {
          id: string
          invoice_item_id: string
          product_id: string | null
          product_name: string | null
          quantity: number
          return_id: string
          total_cost: number
          unit_cost: number
        }
        Insert: {
          id?: string
          invoice_item_id: string
          product_id?: string | null
          product_name?: string | null
          quantity: number
          return_id: string
          total_cost: number
          unit_cost: number
        }
        Update: {
          id?: string
          invoice_item_id?: string
          product_id?: string | null
          product_name?: string | null
          quantity?: number
          return_id?: string
          total_cost?: number
          unit_cost?: number
        }
        Relationships: [
          {
            foreignKeyName: "purchase_return_items_invoice_item_id_fkey"
            columns: ["invoice_item_id"]
            isOneToOne: false
            referencedRelation: "purchase_invoice_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_return_items_return_id_fkey"
            columns: ["return_id"]
            isOneToOne: false
            referencedRelation: "purchase_returns"
            referencedColumns: ["id"]
          },
        ]
      }
      purchase_returns: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          invoice_id: string
          operation_id: string | null
          reason: string | null
          return_number: string
          supplier_id: string | null
          total_amount: number
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          invoice_id: string
          operation_id?: string | null
          reason?: string | null
          return_number: string
          supplier_id?: string | null
          total_amount: number
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          invoice_id?: string
          operation_id?: string | null
          reason?: string | null
          return_number?: string
          supplier_id?: string | null
          total_amount?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_returns_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "purchase_invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_returns_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_balances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_returns_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      recurring_expenses: {
        Row: {
          amount: number | null
          auto_pay: boolean
          auto_pay_account: string | null
          created_at: string | null
          currency: string | null
          custom_type: string | null
          description: string | null
          expense_type: string
          id: string
          interval: string | null
          interval_days: number | null
          is_active: boolean | null
          last_paid_date: string | null
          name: string | null
          next_due_date: string | null
          notes: string | null
          original_amount: number | null
          payment_method: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          amount?: number | null
          auto_pay?: boolean
          auto_pay_account?: string | null
          created_at?: string | null
          currency?: string | null
          custom_type?: string | null
          description?: string | null
          expense_type: string
          id?: string
          interval?: string | null
          interval_days?: number | null
          is_active?: boolean | null
          last_paid_date?: string | null
          name?: string | null
          next_due_date?: string | null
          notes?: string | null
          original_amount?: number | null
          payment_method?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          amount?: number | null
          auto_pay?: boolean
          auto_pay_account?: string | null
          created_at?: string | null
          currency?: string | null
          custom_type?: string | null
          description?: string | null
          expense_type?: string
          id?: string
          interval?: string | null
          interval_days?: number | null
          is_active?: boolean | null
          last_paid_date?: string | null
          name?: string | null
          next_due_date?: string | null
          notes?: string | null
          original_amount?: number | null
          payment_method?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      sales_refund_allocations: {
        Row: {
          created_at: string
          currency: string
          currency_amount: number
          exchange_rate: number
          invoice_id: string
          kind: string
          method: string
          operation_id: string
          receipt_key: string
          settled_amount: number
          settlement_mode: string
          shift_id: string | null
          tender_usd: number
          user_id: string
        }
        Insert: {
          created_at?: string
          currency: string
          currency_amount: number
          exchange_rate: number
          invoice_id: string
          kind: string
          method: string
          operation_id: string
          receipt_key: string
          settled_amount: number
          settlement_mode: string
          shift_id?: string | null
          tender_usd: number
          user_id: string
        }
        Update: {
          created_at?: string
          currency?: string
          currency_amount?: number
          exchange_rate?: number
          invoice_id?: string
          kind?: string
          method?: string
          operation_id?: string
          receipt_key?: string
          settled_amount?: number
          settlement_mode?: string
          shift_id?: string | null
          tender_usd?: number
          user_id?: string
        }
        Relationships: []
      }
      sales_settlement_replays: {
        Row: {
          created_at: string
          kind: string
          operation_id: string
          request: Json
          response: Json
          user_id: string
        }
        Insert: {
          created_at?: string
          kind: string
          operation_id: string
          request: Json
          response: Json
          user_id: string
        }
        Update: {
          created_at?: string
          kind?: string
          operation_id?: string
          request?: Json
          response?: Json
          user_id?: string
        }
        Relationships: []
      }
      security_tamper_logs: {
        Row: {
          client_timestamp: string | null
          device_id: string
          id: string
          metadata: Json | null
          resolved: boolean | null
          server_timestamp: string | null
          tamper_type: string
          user_id: string | null
        }
        Insert: {
          client_timestamp?: string | null
          device_id: string
          id?: string
          metadata?: Json | null
          resolved?: boolean | null
          server_timestamp?: string | null
          tamper_type: string
          user_id?: string | null
        }
        Update: {
          client_timestamp?: string | null
          device_id?: string
          id?: string
          metadata?: Json | null
          resolved?: boolean | null
          server_timestamp?: string | null
          tamper_type?: string
          user_id?: string | null
        }
        Relationships: []
      }
      shift_transactions: {
        Row: {
          amount: number
          created_at: string
          currency: string | null
          currency_amount: number | null
          exchange_rate: number | null
          id: string
          notes: string | null
          reference_id: string | null
          shift_id: string
          type: string
          user_id: string
        }
        Insert: {
          amount?: number
          created_at?: string
          currency?: string | null
          currency_amount?: number | null
          exchange_rate?: number | null
          id?: string
          notes?: string | null
          reference_id?: string | null
          shift_id: string
          type: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string | null
          currency_amount?: number | null
          exchange_rate?: number | null
          id?: string
          notes?: string | null
          reference_id?: string | null
          shift_id?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      stock_count_items: {
        Row: {
          actual_qty: number
          count_id: string
          created_at: string
          expected_qty: number
          id: string
          notes: string | null
          product_id: string
          product_name: string | null
          unit_cost: number | null
          variance: number
          variance_value: number | null
        }
        Insert: {
          actual_qty?: number
          count_id: string
          created_at?: string
          expected_qty?: number
          id?: string
          notes?: string | null
          product_id: string
          product_name?: string | null
          unit_cost?: number | null
          variance?: number
          variance_value?: number | null
        }
        Update: {
          actual_qty?: number
          count_id?: string
          created_at?: string
          expected_qty?: number
          id?: string
          notes?: string | null
          product_id?: string
          product_name?: string | null
          unit_cost?: number | null
          variance?: number
          variance_value?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_count_items_count_id_fkey"
            columns: ["count_id"]
            isOneToOne: false
            referencedRelation: "stock_counts"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_counts: {
        Row: {
          completed_at: string | null
          count_date: string
          counted_by: string | null
          counted_by_name: string | null
          created_at: string
          id: string
          items_count: number | null
          notes: string | null
          status: string
          total_variance_value: number | null
          updated_at: string
          user_id: string
          warehouse_id: string | null
        }
        Insert: {
          completed_at?: string | null
          count_date?: string
          counted_by?: string | null
          counted_by_name?: string | null
          created_at?: string
          id?: string
          items_count?: number | null
          notes?: string | null
          status?: string
          total_variance_value?: number | null
          updated_at?: string
          user_id: string
          warehouse_id?: string | null
        }
        Update: {
          completed_at?: string | null
          count_date?: string
          counted_by?: string | null
          counted_by_name?: string | null
          created_at?: string
          id?: string
          items_count?: number | null
          notes?: string | null
          status?: string
          total_variance_value?: number | null
          updated_at?: string
          user_id?: string
          warehouse_id?: string | null
        }
        Relationships: []
      }
      stock_damages: {
        Row: {
          cost_value: number | null
          created_at: string
          damaged_at: string
          id: string
          notes: string | null
          product_id: string
          product_name: string | null
          quantity: number
          reason: string | null
          recorded_by: string | null
          recorded_by_name: string | null
          source: string | null
          source_ref: string | null
          unit_cost: number | null
          user_id: string
          warehouse_id: string | null
        }
        Insert: {
          cost_value?: number | null
          created_at?: string
          damaged_at?: string
          id?: string
          notes?: string | null
          product_id: string
          product_name?: string | null
          quantity?: number
          reason?: string | null
          recorded_by?: string | null
          recorded_by_name?: string | null
          source?: string | null
          source_ref?: string | null
          unit_cost?: number | null
          user_id: string
          warehouse_id?: string | null
        }
        Update: {
          cost_value?: number | null
          created_at?: string
          damaged_at?: string
          id?: string
          notes?: string | null
          product_id?: string
          product_name?: string | null
          quantity?: number
          reason?: string | null
          recorded_by?: string | null
          recorded_by_name?: string | null
          source?: string | null
          source_ref?: string | null
          unit_cost?: number | null
          user_id?: string
          warehouse_id?: string | null
        }
        Relationships: []
      }
      stock_movements: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          idempotency_key: string
          invoice_id: string | null
          invoice_number: string | null
          metadata: Json
          movement_type: string
          product_id: string
          product_name: string | null
          quantity_after: number
          quantity_before: number
          quantity_delta: number
          source: string
          unit_cost: number
          user_id: string
          warehouse_id: string | null
          warehouse_name: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          idempotency_key: string
          invoice_id?: string | null
          invoice_number?: string | null
          metadata?: Json
          movement_type: string
          product_id: string
          product_name?: string | null
          quantity_after: number
          quantity_before: number
          quantity_delta: number
          source?: string
          unit_cost?: number
          user_id: string
          warehouse_id?: string | null
          warehouse_name?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          idempotency_key?: string
          invoice_id?: string | null
          invoice_number?: string | null
          metadata?: Json
          movement_type?: string
          product_id?: string
          product_name?: string | null
          quantity_after?: number
          quantity_before?: number
          quantity_delta?: number
          source?: string
          unit_cost?: number
          user_id?: string
          warehouse_id?: string | null
          warehouse_name?: string | null
        }
        Relationships: []
      }
      stock_transfer_items: {
        Row: {
          id: string
          product_id: string
          quantity: number
          quantity_in_pieces: number
          transfer_id: string
          unit: string | null
        }
        Insert: {
          id?: string
          product_id: string
          quantity: number
          quantity_in_pieces: number
          transfer_id: string
          unit?: string | null
        }
        Update: {
          id?: string
          product_id?: string
          quantity?: number
          quantity_in_pieces?: number
          transfer_id?: string
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfer_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfer_items_transfer_id_fkey"
            columns: ["transfer_id"]
            isOneToOne: false
            referencedRelation: "stock_transfers"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_transfers: {
        Row: {
          created_at: string | null
          from_warehouse_id: string
          id: string
          notes: string | null
          parent_transfer_id: string | null
          status: string | null
          to_warehouse_id: string
          transfer_number: string
          transfer_type: string
          transferred_at: string | null
          transferred_by: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          from_warehouse_id: string
          id?: string
          notes?: string | null
          parent_transfer_id?: string | null
          status?: string | null
          to_warehouse_id: string
          transfer_number: string
          transfer_type?: string
          transferred_at?: string | null
          transferred_by?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          from_warehouse_id?: string
          id?: string
          notes?: string | null
          parent_transfer_id?: string | null
          status?: string | null
          to_warehouse_id?: string
          transfer_number?: string
          transfer_type?: string
          transferred_at?: string | null
          transferred_by?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfers_from_warehouse_id_fkey"
            columns: ["from_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_parent_transfer_id_fkey"
            columns: ["parent_transfer_id"]
            isOneToOne: false
            referencedRelation: "stock_transfers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_to_warehouse_id_fkey"
            columns: ["to_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      store_settings: {
        Row: {
          address: string | null
          created_at: string | null
          email: string | null
          exchange_rates: Json | null
          id: string
          logo_url: string | null
          name: string
          phone: string | null
          primary_currency: string | null
          shift_variance_tolerance_usd: number
          store_type: string | null
          surplus_as_profit: boolean
          sync_settings: Json | null
          tax_enabled: boolean | null
          tax_rate: number | null
          updated_at: string | null
          user_id: string | null
        }
        Insert: {
          address?: string | null
          created_at?: string | null
          email?: string | null
          exchange_rates?: Json | null
          id?: string
          logo_url?: string | null
          name?: string
          phone?: string | null
          primary_currency?: string | null
          shift_variance_tolerance_usd?: number
          store_type?: string | null
          surplus_as_profit?: boolean
          sync_settings?: Json | null
          tax_enabled?: boolean | null
          tax_rate?: number | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          address?: string | null
          created_at?: string | null
          email?: string | null
          exchange_rates?: Json | null
          id?: string
          logo_url?: string | null
          name?: string
          phone?: string | null
          primary_currency?: string | null
          shift_variance_tolerance_usd?: number
          store_type?: string | null
          surplus_as_profit?: boolean
          sync_settings?: Json | null
          tax_enabled?: boolean | null
          tax_rate?: number | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      stores: {
        Row: {
          address: string | null
          allow_negative_stock: boolean
          appearance_settings: Json | null
          created_at: string | null
          currency_symbol: string | null
          email: string | null
          exchange_rates: Json | null
          font_family: string | null
          id: string
          language: string | null
          logo_url: string | null
          name: string
          notification_settings: Json | null
          phone: string | null
          primary_currency: string | null
          print_settings: Json | null
          shift_variance_tolerance_usd: number
          store_type: string | null
          surplus_as_profit: boolean
          sync_settings: Json | null
          tax_enabled: boolean | null
          tax_rate: number | null
          tax_type: string | null
          theme: string | null
          theme_settings: Json | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          address?: string | null
          allow_negative_stock?: boolean
          appearance_settings?: Json | null
          created_at?: string | null
          currency_symbol?: string | null
          email?: string | null
          exchange_rates?: Json | null
          font_family?: string | null
          id?: string
          language?: string | null
          logo_url?: string | null
          name?: string
          notification_settings?: Json | null
          phone?: string | null
          primary_currency?: string | null
          print_settings?: Json | null
          shift_variance_tolerance_usd?: number
          store_type?: string | null
          surplus_as_profit?: boolean
          sync_settings?: Json | null
          tax_enabled?: boolean | null
          tax_rate?: number | null
          tax_type?: string | null
          theme?: string | null
          theme_settings?: Json | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          address?: string | null
          allow_negative_stock?: boolean
          appearance_settings?: Json | null
          created_at?: string | null
          currency_symbol?: string | null
          email?: string | null
          exchange_rates?: Json | null
          font_family?: string | null
          id?: string
          language?: string | null
          logo_url?: string | null
          name?: string
          notification_settings?: Json | null
          phone?: string | null
          primary_currency?: string | null
          print_settings?: Json | null
          shift_variance_tolerance_usd?: number
          store_type?: string | null
          surplus_as_profit?: boolean
          sync_settings?: Json | null
          tax_enabled?: boolean | null
          tax_rate?: number | null
          tax_type?: string | null
          theme?: string | null
          theme_settings?: Json | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      subscription_plans: {
        Row: {
          activation_message: string | null
          allow_images_above_limit: boolean
          audience: string
          badge: string | null
          created_at: string
          description: string | null
          duration_days: number
          enabled: boolean
          equivalents: Json
          features: string[] | null
          id: string
          max_cashiers: number
          max_products: number
          name: string
          price_usd: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          activation_message?: string | null
          allow_images_above_limit?: boolean
          audience?: string
          badge?: string | null
          created_at?: string
          description?: string | null
          duration_days?: number
          enabled?: boolean
          equivalents?: Json
          features?: string[] | null
          id?: string
          max_cashiers?: number
          max_products?: number
          name: string
          price_usd?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          activation_message?: string | null
          allow_images_above_limit?: boolean
          audience?: string
          badge?: string | null
          created_at?: string
          description?: string | null
          duration_days?: number
          enabled?: boolean
          equivalents?: Json
          features?: string[] | null
          id?: string
          max_cashiers?: number
          max_products?: number
          name?: string
          price_usd?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      subscription_requests: {
        Row: {
          admin_note: string | null
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          equivalents_snapshot: Json
          id: string
          method_id: string | null
          method_name: string
          notes: string | null
          payer_name: string | null
          payer_ref: string | null
          plan_audience: string
          plan_days: number
          plan_id: string | null
          plan_name: string
          price_usd: number
          proof_path: string | null
          ref_code: string
          status: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          admin_note?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          equivalents_snapshot?: Json
          id?: string
          method_id?: string | null
          method_name: string
          notes?: string | null
          payer_name?: string | null
          payer_ref?: string | null
          plan_audience: string
          plan_days: number
          plan_id?: string | null
          plan_name: string
          price_usd: number
          proof_path?: string | null
          ref_code: string
          status?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          admin_note?: string | null
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          equivalents_snapshot?: Json
          id?: string
          method_id?: string | null
          method_name?: string
          notes?: string | null
          payer_name?: string | null
          payer_ref?: string | null
          plan_audience?: string
          plan_days?: number
          plan_id?: string | null
          plan_name?: string
          price_usd?: number
          proof_path?: string | null
          ref_code?: string
          status?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_requests_method_id_fkey"
            columns: ["method_id"]
            isOneToOne: false
            referencedRelation: "payment_methods"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscription_requests_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "subscription_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      supplier_ledger_entries: {
        Row: {
          amount: number
          created_at: string
          created_by: string | null
          entry_type: string
          id: string
          note: string | null
          operation_id: string | null
          payment_method: string | null
          payment_source: string | null
          reference_id: string | null
          reference_type: string | null
          shift_id: string | null
          supplier_id: string
          user_id: string
        }
        Insert: {
          amount: number
          created_at?: string
          created_by?: string | null
          entry_type: string
          id?: string
          note?: string | null
          operation_id?: string | null
          payment_method?: string | null
          payment_source?: string | null
          reference_id?: string | null
          reference_type?: string | null
          shift_id?: string | null
          supplier_id: string
          user_id: string
        }
        Update: {
          amount?: number
          created_at?: string
          created_by?: string | null
          entry_type?: string
          id?: string
          note?: string | null
          operation_id?: string | null
          payment_method?: string | null
          payment_source?: string | null
          reference_id?: string | null
          reference_type?: string | null
          shift_id?: string | null
          supplier_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "supplier_ledger_entries_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "supplier_balances"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supplier_ledger_entries_supplier_id_fkey"
            columns: ["supplier_id"]
            isOneToOne: false
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
        ]
      }
      suppliers: {
        Row: {
          company: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          phone: string | null
          user_id: string
        }
        Insert: {
          company?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          phone?: string | null
          user_id: string
        }
        Update: {
          company?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          phone?: string | null
          user_id?: string
        }
        Relationships: []
      }
      support_conversations: {
        Row: {
          created_at: string
          id: string
          last_message_at: string
          owner_id: string | null
          status: string
          store_name: string | null
          updated_at: string
          user_email: string | null
          user_id: string
          user_name: string | null
          user_phone: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          last_message_at?: string
          owner_id?: string | null
          status?: string
          store_name?: string | null
          updated_at?: string
          user_email?: string | null
          user_id: string
          user_name?: string | null
          user_phone?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          last_message_at?: string
          owner_id?: string | null
          status?: string
          store_name?: string | null
          updated_at?: string
          user_email?: string | null
          user_id?: string
          user_name?: string | null
          user_phone?: string | null
        }
        Relationships: []
      }
      support_messages: {
        Row: {
          attachment_url: string | null
          conversation_id: string
          created_at: string
          id: string
          is_read: boolean
          message: string
          notified_native: boolean | null
          push_sent: boolean
          sender_id: string
          sender_role: string
        }
        Insert: {
          attachment_url?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          is_read?: boolean
          message: string
          notified_native?: boolean | null
          push_sent?: boolean
          sender_id: string
          sender_role?: string
        }
        Update: {
          attachment_url?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          is_read?: boolean
          message?: string
          notified_native?: boolean | null
          push_sent?: boolean
          sender_id?: string
          sender_role?: string
        }
        Relationships: [
          {
            foreignKeyName: "support_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "support_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      user_notifications: {
        Row: {
          action_url: string | null
          created_at: string
          id: string
          is_archived: boolean
          is_read: boolean
          message: string
          metadata: Json | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          action_url?: string | null
          created_at?: string
          id?: string
          is_archived?: boolean
          is_read?: boolean
          message: string
          metadata?: Json | null
          title: string
          type?: string
          user_id: string
        }
        Update: {
          action_url?: string | null
          created_at?: string
          id?: string
          is_archived?: boolean
          is_read?: boolean
          message?: string
          metadata?: Json | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      user_push_tokens: {
        Row: {
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          can_refund: boolean
          created_at: string
          id: string
          is_active: boolean | null
          owner_id: string | null
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          can_refund?: boolean
          created_at?: string
          id?: string
          is_active?: boolean | null
          owner_id?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          can_refund?: boolean
          created_at?: string
          id?: string
          is_active?: boolean | null
          owner_id?: string | null
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      warehouse_stock: {
        Row: {
          id: string
          last_updated: string | null
          product_id: string
          quantity: number | null
          quantity_bulk: number | null
          warehouse_id: string
        }
        Insert: {
          id?: string
          last_updated?: string | null
          product_id: string
          quantity?: number | null
          quantity_bulk?: number | null
          warehouse_id: string
        }
        Update: {
          id?: string
          last_updated?: string | null
          product_id?: string
          quantity?: number | null
          quantity_bulk?: number | null
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_stock_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warehouse_stock_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouses: {
        Row: {
          address: string | null
          assigned_cashier_id: string | null
          created_at: string | null
          id: string
          is_active: boolean | null
          is_default: boolean | null
          name: string
          phone: string | null
          type: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          address?: string | null
          assigned_cashier_id?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          is_default?: boolean | null
          name: string
          phone?: string | null
          type?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          address?: string | null
          assigned_cashier_id?: string | null
          created_at?: string | null
          id?: string
          is_active?: boolean | null
          is_default?: boolean | null
          name?: string
          phone?: string | null
          type?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      _invoice_accounting_state: {
        Row: {
          cogs: number | null
          invoice_id: string | null
          net_revenue: number | null
          pending_profit: number | null
          realized_profit: number | null
          user_id: string | null
        }
        Relationships: []
      }
      boss_owners_view: {
        Row: {
          cashier_count: number | null
          device_id: string | null
          full_name: string | null
          is_active: boolean | null
          license_expires: string | null
          license_revoked: boolean | null
          license_tier: string | null
          max_cashiers: number | null
          role: Database["public"]["Enums"]["app_role"] | null
          role_created_at: string | null
          user_id: string | null
        }
        Relationships: []
      }
      customer_credit_balances: {
        Row: {
          credit_limit: number | null
          customer_id: string | null
          name: string | null
          store_credit: number | null
          total_debt: number | null
          user_id: string | null
        }
        Relationships: []
      }
      partner_ledger_reconciliation: {
        Row: {
          confirmed_profit: number | null
          current_balance: number | null
          ledger_balance: number | null
          ledger_confirmed: number | null
          ledger_pending: number | null
          ledger_withdrawn: number | null
          mismatch: boolean | null
          name: string | null
          partner_id: string | null
          pending_profit: number | null
          total_withdrawn: number | null
          user_id: string | null
        }
        Relationships: []
      }
      supplier_balances: {
        Row: {
          balance_due: number | null
          company: string | null
          id: string | null
          is_active: boolean | null
          name: string | null
          phone: string | null
          user_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      _allocate_sales_refund: {
        Args: {
          _inv: Database["public"]["Tables"]["invoices"]["Row"]
          _kind: string
          _mode: string
          _operation: string
          _shift: string
          _wanted: number
        }
        Returns: Json
      }
      _assert_accounting_posting_open: {
        Args: { _label: string; _owner: string; _posted_at: string }
        Returns: undefined
      }
      _assert_sales_refund_currency: {
        Args: {
          _currency: string
          _currency_amount: number
          _rate: number
          _settlement: Json
        }
        Returns: undefined
      }
      _capture_invoice_accounting_state: {
        Args: { _invoice_id: string; _owner_hint: string }
        Returns: undefined
      }
      _credit_actor: { Args: { _need_refund?: boolean }; Returns: string }
      _inventory_valuation_for_period: {
        Args: {
          _owner: string
          _period_end: string
          _period_start: string
          _timezone: string
        }
        Returns: number
      }
      _owner_purge_allowed: { Args: never; Returns: boolean }
      _posflow_integrity_core: { Args: { _owner: string }; Returns: Json }
      _purchase_drawer_payment_for_cancellation: {
        Args: { _invoice_id: string; _owner: string; _paid_amount: number }
        Returns: {
          amount: number
          created_at: string
          currency: string | null
          currency_amount: number | null
          exchange_rate: number | null
          id: string
          notes: string | null
          reference_id: string | null
          shift_id: string
          type: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "shift_transactions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      _read_sales_settlement_replay: {
        Args: {
          _kind: string
          _operation: string
          _owner: string
          _request: Json
        }
        Returns: Json
      }
      _register_serials: {
        Args: {
          _cost: number
          _invoice: string
          _owner: string
          _product: string
          _qty: number
          _serials: string[]
        }
        Returns: number
      }
      _split_reversal_by_category: {
        Args: { _history: Json; _invoice_number: string; _rec: Json }
        Returns: Json
      }
      _supplier_drawer_tx: {
        Args: {
          _amount: number
          _ccy: string
          _ccy_amount: number
          _note: string
          _owner: string
          _rate: number
          _ref: string
          _shift: string
          _type: string
        }
        Returns: undefined
      }
      _supplier_owner: { Args: never; Returns: string }
      activate_code_strict: {
        Args: {
          p_code: string
          p_device_id: string
          p_user_email: string
          p_user_id: string
        }
        Returns: Json
      }
      activate_code_strict__impl: {
        Args: {
          p_code: string
          p_device_id: string
          p_user_email: string
          p_user_id: string
        }
        Returns: Json
      }
      add_expense_atomic: {
        Args: {
          _amount: number
          _date?: string
          _description?: string
          _exchange_rate?: number
          _expense_type: string
          _notes?: string
          _operation_id: string
          _original_amount?: number
          _original_currency?: string
          _paid_from?: string
          _shift_id?: string
          _occurred_at?: string
        }
        Returns: Json
      }
      add_product_quantity: {
        Args: { _amount: number; _product_id: string }
        Returns: number
      }
      apply_store_credit_to_debt_atomic: {
        Args: { _amount: number; _debt_id: string; _operation_id: string; _occurred_at?: string }
        Returns: Json
      }
      approve_subscription_request_atomic: {
        Args: { p_admin_note?: string; p_request_id: string }
        Returns: Json
      }
      assert_period_open: {
        Args: { _date: string; _owner: string; _what?: string }
        Returns: undefined
      }
      assert_period_open__impl: {
        Args: { _date: string; _owner: string; _what?: string }
        Returns: undefined
      }
      assign_store_and_profile_phone: {
        Args: { _phone: string }
        Returns: Json
      }
      boss_activate_license: {
        Args: {
          p_admin_note?: string
          p_custom_days?: number
          p_mode?: string
          p_plan_id?: string
          p_request_id?: string
          p_target_user_id?: string
        }
        Returns: Json
      }
      boss_ban_user: {
        Args: { p_reason?: string; p_target_user_id: string }
        Returns: Json
      }
      boss_change_user_password: {
        Args: { _new_password: string; _target_user_id: string }
        Returns: Json
      }
      boss_direct_activate_by_plan: {
        Args: {
          p_custom_days?: number
          p_plan_id?: string
          p_target_user_id: string
        }
        Returns: Json
      }
      boss_expired_trials: {
        Args: { _min_days?: number }
        Returns: {
          customers_count: number
          days_since_expired: number
          email: string
          full_name: string
          invoices_count: number
          phone: string
          products_count: number
          store_name: string
          trial_expired_at: string
          user_id: string
        }[]
      }
      boss_hard_delete_user: {
        Args: { _target_user_id: string }
        Returns: Json
      }
      boss_reactivate_user_license: {
        Args: { _target_user_id: string }
        Returns: Json
      }
      boss_revoke_user_license: {
        Args: { _target_user_id: string }
        Returns: Json
      }
      boss_set_single_device: {
        Args: { p_target_email: string }
        Returns: Json
      }
      boss_unban_user: { Args: { p_target_user_id: string }; Returns: Json }
      boss_update_license: {
        Args: {
          p_add_days?: number
          p_max_cashiers?: number
          p_max_products?: number
          p_note?: string
          p_target_user_id: string
        }
        Returns: Json
      }
      caller_can_query_account: { Args: { _target: string }; Returns: boolean }
      can_add_cashier: { Args: { _owner_id: string }; Returns: boolean }
      can_add_cashier__impl: { Args: { _owner_id: string }; Returns: boolean }
      can_refund_invoices: { Args: { _user_id: string }; Returns: boolean }
      can_refund_invoices__impl: {
        Args: { _user_id: string }
        Returns: boolean
      }
      cancel_debt_atomic: {
        Args: { _debt_id: string; _reason?: string }
        Returns: Json
      }
      cancel_purchase_invoice_atomic:
        | { Args: { _invoice_id: string; _reason?: string }; Returns: boolean }
        | {
            Args: {
              _invoice_id: string
              _reason: string
              _settlement_shift_id: string
            }
            Returns: boolean
          }
      check_and_bind_device: { Args: { p_device_id: string }; Returns: Json }
      check_boss_push_secret: { Args: { p_secret: string }; Returns: boolean }
      check_phone_email_availability: {
        Args: { _email: string; _exclude_user_id?: string; _phone: string }
        Returns: Json
      }
      check_product_addition_limit: {
        Args: { p_has_image: boolean; p_owner_id: string }
        Returns: Json
      }
      check_product_addition_limit__impl: {
        Args: { p_has_image: boolean; p_owner_id: string }
        Returns: Json
      }
      check_store_phone_status: { Args: { _phone: string }; Returns: Json }
      clean_old_error_logs: { Args: never; Returns: number }
      clear_user_pin: { Args: { _target_user_id: string }; Returns: boolean }
      close_accounting_period_atomic: {
        Args: { _period_end: string; _period_start: string; _timezone?: string }
        Returns: Json
      }
      close_cash_shift_atomic: {
        Args: {
          _actual_balance: number
          _counts?: Json
          _decision?: string
          _shift_id: string
          _variance_reason?: string
          _occurred_at?: string
        }
        Returns: Json
      }
      complete_phone_transfer: {
        Args: { _entered_code: string; _request_id: string }
        Returns: Json
      }
      confirm_partner_debt_profit_atomic: {
        Args: { _invoice_id: string; _payment_ratio: number }
        Returns: Json
      }
      confirm_subscription_request: {
        Args: { p_request_id: string }
        Returns: Json
      }
      count_owner_cashiers: { Args: { _owner_id: string }; Returns: number }
      count_owner_cashiers__impl: {
        Args: { _owner_id: string }
        Returns: number
      }
      create_subscription_request: {
        Args: { p_method_id: string; p_plan_id: string }
        Returns: Json
      }
      create_manual_debt_atomic: {
        Args: {
          _id: string
          _invoice_id: string | null
          _customer_name: string
          _customer_phone: string | null
          _total_debt: number
          _due_date?: string | null
          _notes?: string | null
          _is_cash_debt?: boolean
          _occurred_at?: string
        }
        Returns: Json
      }
      create_supplier_atomic: {
        Args: {
          _company?: string
          _name: string
          _notes?: string
          _phone?: string
        }
        Returns: string
      }
      deduct_product_quantity: {
        Args: { _amount: number; _product_id: string }
        Returns: number
      }
      delete_debt_atomic: {
        Args: { _debt_id: string; _reason?: string }
        Returns: Json
      }
      delete_expense_atomic: {
        Args: { _expense_id: string; _reason?: string; _shift_id?: string; _occurred_at?: string }
        Returns: Json
      }
      delete_owner_cascade: { Args: { _owner_id: string }; Returns: boolean }
      distribute_invoice_partner_profits_atomic: {
        Args: { _invoice_id: string }
        Returns: Json
      }
      distribute_sale_profit_to_partners_atomic: {
        Args: {
          _category_profits: Json
          _customer_name: string
          _invoice_id: string
          _is_debt: boolean
        }
        Returns: Json
      }
      edit_purchase_invoice_atomic: {
        Args: {
          _invoice_id: string
          _new_lines: Json
          _op_id: string
          _reason?: string
        }
        Returns: string
      }
      finalize_purchase_invoice_atomic: {
        Args: { _invoice_id: string; _occurred_at?: string }
        Returns: Json
      }
      get_boss_owners: {
        Args: never
        Returns: {
          cashier_count: number | null
          device_id: string | null
          full_name: string | null
          is_active: boolean | null
          license_expires: string | null
          license_revoked: boolean | null
          license_tier: string | null
          max_cashiers: number | null
          role: Database["public"]["Enums"]["app_role"] | null
          role_created_at: string | null
          user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "boss_owners_view"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      get_boss_telegram_alert_config: { Args: never; Returns: Json }
      get_inventory_value: {
        Args: { _owner_id: string }
        Returns: {
          total_cost: number
          total_sale: number
          total_skus: number
          total_units: number
        }[]
      }
      get_next_invoice_number: { Args: { _user_id?: string }; Returns: number }
      get_owner_id: { Args: { _user_id: string }; Returns: string }
      get_owner_id__resolve: { Args: { _user_id: string }; Returns: string }
      get_public_contact_links: { Args: never; Returns: Json }
      get_sales_full_refund_settlement: {
        Args: { _invoice_number: string }
        Returns: Json
      }
      get_stock_discrepancies: {
        Args: never
        Returns: {
          actual_quantity: number
          expected_quantity: number
          last_movement_at: string
          product_id: string
          product_name: string
          unit_cost: number
          variance: number
          variance_value: number
          warehouse_id: string
          warehouse_name: string
        }[]
      }
      get_user_role: {
        Args: { _user_id: string }
        Returns: Database["public"]["Enums"]["app_role"]
      }
      get_user_storage_stats: {
        Args: { _target_user_id: string }
        Returns: Json
      }
      hard_delete_product_atomic: {
        Args: { _product_id: string }
        Returns: Json
      }
      has_paid_write_access: { Args: { _user_id: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_boss: { Args: { _user_id: string }; Returns: boolean }
      is_device_banned: { Args: { p_device_id: string }; Returns: boolean }
      is_first_user: { Args: never; Returns: boolean }
      is_license_valid: { Args: { _user_id: string }; Returns: boolean }
      is_store_owner: { Args: { _user_id: string }; Returns: boolean }
      issue_offline_lease: { Args: { p_device_id: string }; Returns: Json }
      issue_store_credit_atomic: {
        Args: {
          _amount: number
          _customer_id: string
          _invoice_number: string
          _operation_id: string
          _reason: string
          _occurred_at?: string
        }
        Returns: string
      }
      link_purchase_to_supplier_atomic: {
        Args: {
          _invoice_id: string
          _paid_amount?: number
          _supplier_id: string
        }
        Returns: Json
      }
      lookup_serial: { Args: { _serial: string }; Returns: Json }
      mark_all_support_messages_read: { Args: never; Returns: Json }
      mark_invoice_digital: {
        Args: { _invoice_number: string }
        Returns: boolean
      }
      normalize_phone_number: { Args: { p_phone: string }; Returns: string }
      partner_deposit_atomic: {
        Args: {
          _amount_usd: number
          _currency?: string
          _deposit_target?: string
          _exchange_rate?: number
          _notes?: string
          _original_amount?: number
          _partner_id: string
          _shift_id?: string
        }
        Returns: Json
      }
      partner_withdrawal_atomic: {
        Args: {
          _amount: number
          _currency?: string
          _exchange_rate?: number
          _notes?: string
          _operation_id?: string
          _original_amount?: number
          _partner_id: string
          _shift_id?: string
          _withdrawal_type: string
          _occurred_at?: string
        }
        Returns: Json
      }
      pay_supplier_atomic: {
        Args: {
          _amount: number
          _currency?: string
          _currency_amount?: number
          _method: string
          _note: string
          _operation_id: string
          _rate?: number
          _shift_id?: string
          _source?: string
          _supplier_id: string
        }
        Returns: string
      }
      payout_store_credit_atomic: {
        Args: {
          _amount: number
          _currency?: string
          _currency_amount?: number
          _customer_id: string
          _operation_id: string
          _rate?: number
          _shift_id: string
          _occurred_at?: string
        }
        Returns: string
      }
      posflow_integrity_check: { Args: never; Returns: Json }
      post_shift_sale_atomic: {
        Args: {
          _amount_usd: number
          _currency?: string
          _currency_amount?: number
          _exchange_rate?: number
          _notes?: string
          _operation_id: string
          _shift_id: string
        }
        Returns: Json
      }
      process_pos_sale_atomic: {
        Args: {
          _currency: string
          _customer_name: string
          _customer_phone: string
          _discount: number
          _discount_percentage: number
          _down_payment?: number
          _exchange_rate?: number
          _items: Json
          _operation_id: string
          _payment_type: string
          _profit: number
          _sale_at?: string
          _subtotal: number
          _tax_amount: number
          _tax_mode?: string
          _tax_rate: number
          _total: number
          _warehouse_id: string
        }
        Returns: {
          already_processed: boolean
          cogs: number
          debt_paid: number
          debt_remaining: number
          discount: number
          invoice_id: string
          invoice_number: string
          profit: number
          stock_shortage: boolean
          subtotal: number
          success: boolean
          tax_amount: number
          total: number
        }[]
      }
      process_pos_sale_with_drawer_atomic: {
        Args: {
          _currency: string
          _currency_amount?: number
          _customer_name: string
          _customer_phone: string
          _discount: number
          _discount_percentage: number
          _down_payment?: number
          _exchange_rate?: number
          _items: Json
          _operation_id: string
          _payment_method?: string
          _payment_type: string
          _profit: number
          _sale_at?: string
          _shift_id?: string
          _subtotal: number
          _tax_amount: number
          _tax_mode?: string
          _tax_rate: number
          _total: number
          _warehouse_id: string
        }
        Returns: {
          already_processed: boolean
          cogs: number
          debt_paid: number
          debt_remaining: number
          discount: number
          invoice_id: string
          invoice_number: string
          profit: number
          stock_shortage: boolean
          subtotal: number
          success: boolean
          tax_amount: number
          total: number
        }[]
      }
      process_quick_purchase_atomic: {
        Args: { _operation_id: string; _purchase: Json; _occurred_at?: string }
        Returns: Json
      }
      purchase_return_atomic: {
        Args: {
          _invoice_id: string
          _lines: Json
          _operation_id: string
          _reason: string
        }
        Returns: string
      }
      purge_owner_data: { Args: { _owner_id: string }; Returns: Json }
      recalc_customer_open_debt: {
        Args: { _customer: string; _owner: string }
        Returns: undefined
      }
      recalc_pos_invoice_profit: {
        Args: { _invoice_id: string }
        Returns: undefined
      }
      receive_stock_wac: {
        Args: {
          _product_id: string
          _quantity: number
          _reference?: string
          _unit_cost: number
        }
        Returns: {
          new_cost: number
          new_quantity: number
        }[]
      }
      record_debt_payment_atomic: {
        Args: {
          _amount: number
          _currency?: string
          _currency_amount?: number
          _debt_id: string
          _exchange_rate?: number
          _operation_id: string
          _payment_method?: string
          _shift_id?: string
          _occurred_at?: string
        }
        Returns: Json
      }
      settle_invoice_debts_atomic: {
        Args: { _invoice_number: string; _shift_id: string; _operation_id: string; _occurred_at?: string }
        Returns: number
      }
      record_shift_fx_atomic: {
        Args: {
          _from_amount: number
          _from_ccy: string
          _from_usd: number
          _occurred_at?: string
          _operation_id: string
          _shift_id: string
          _to_amount: number
          _to_ccy: string
          _to_usd: number
        }
        Returns: undefined
      }
      record_stock_damage_atomic: {
        Args: {
          _apply_to_stock?: boolean
          _notes?: string
          _product_id: string
          _quantity: number
          _reason?: string
          _source?: string
          _source_ref?: string
          _unit_cost?: number
          _warehouse_id: string
        }
        Returns: string
      }
      refund_invoice_atomic: {
        Args: {
          _currency?: string
          _currency_amount?: number
          _exchange_rate?: number
          _invoice_number: string
          _settlement_mode?: string
          _shift_id?: string
          _source?: string
          _occurred_at?: string
        }
        Returns: {
          already_refunded: boolean
          customer_name: string
          deleted_debt_amount: number
          invoice_currency: string
          invoice_id: string
          invoice_number: string
          invoice_total: number
          restored_item_count: number
          restored_unit_count: number
          success: boolean
        }[]
      }
      refund_invoice_partial_atomic: {
        Args: {
          _currency?: string
          _currency_amount?: number
          _exchange_rate?: number
          _invoice_number: string
          _items: Json
          _operation_id: string
          _settlement_mode?: string
          _shift_id?: string
          _occurred_at?: string
        }
        Returns: Json
      }
      register_boss_push_token: {
        Args: { p_token: string }
        Returns: undefined
      }
      register_push_token: { Args: { p_token: string }; Returns: undefined }
      register_serials_atomic: {
        Args: { _product_id: string; _serials: string[] }
        Returns: number
      }
      release_pending_partner_profits_for_invoice: {
        Args: { _invoice_id: string }
        Returns: number
      }
      release_serials_atomic: {
        Args: { _invoice_number: string; _serials: string[] }
        Returns: number
      }
      request_device_reset_secure:
        | { Args: { _license_key: string; _user_email: string }; Returns: Json }
        | { Args: { p_user_id: string }; Returns: Json }
      reset_device_for_user: {
        Args: { p_target_email: string }
        Returns: boolean
      }
      reset_user_device: { Args: { _target_user_id: string }; Returns: boolean }
      reset_user_store_data: { Args: never; Returns: Json }
      resolve_shift_variance_atomic: {
        Args: { _decision: string; _note?: string; _shift_id: string }
        Returns: Json
      }
      reverse_expense_atomic: {
        Args: { p_expense_id: string; p_reason?: string; p_shift_id?: string }
        Returns: Json
      }
      revert_invoice_partner_profits_atomic: {
        Args: {
          _category_profits?: Json
          _invoice_id: string
          _revert_ratio?: number
        }
        Returns: Json
      }
      revoke_license: {
        Args: { _license_id: string; _reason?: string }
        Returns: boolean
      }
      revoke_user_sessions: { Args: { p_user_id: string }; Returns: number }
      save_store_appearance: {
        Args: { _appearance?: Json; _font_family: string; _theme?: string }
        Returns: Json
      }
      send_support_message: {
        Args: { _conversation_id?: string; _message: string }
        Returns: Json
      }
      set_customer_credit_limit_atomic: {
        Args: { _customer_id: string; _limit: number }
        Returns: undefined
      }
      set_user_pin: {
        Args: { _raw_pin: string; _target_user_id: string }
        Returns: boolean
      }
      supplier_refund_atomic: {
        Args: {
          _amount: number
          _currency?: string
          _currency_amount?: number
          _method: string
          _note: string
          _operation_id: string
          _rate?: number
          _shift_id?: string
          _source?: string
          _supplier_id: string
        }
        Returns: string
      }
      unregister_boss_push_token: {
        Args: { p_token: string }
        Returns: undefined
      }
      unregister_push_token: { Args: { p_token: string }; Returns: undefined }
      update_category_atomic: {
        Args: { _category_id: string; _new_name: string }
        Returns: Json
      }
      verify_user_pin: {
        Args: { _entered_pin: string; _user_id: string }
        Returns: boolean
      }
      writeoff_debt_atomic: {
        Args: { _debt_id: string; _operation_id: string; _reason: string; _occurred_at?: string }
        Returns: Json
      }
    }
    Enums: {
      app_role: "admin" | "cashier" | "boss"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "cashier", "boss"],
    },
  },
} as const
